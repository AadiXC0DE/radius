import { ipcMain, type IpcMainEvent, type WebContents } from 'electron'
import { randomUUID } from 'node:crypto'

import type {
  SolAgentHostBrowserHarnessContext,
  SolAgentHostBrowserHarnessControlLease,
} from '@shared/agent-runtime/agent-host-contracts'
import {
  AGENT_TABS_COMMAND_CHANNEL,
  AGENT_TABS_ERROR_UNAVAILABLE,
  agentTabsReplyChannel,
  type AgentTabSnapshot,
  type AgentTabsCommand,
  type AgentTabsCommandPayload,
  type AgentTabsErrorCode,
  type AgentTabsResponse,
} from '@shared/tabs/agent-tabs'

import {
  clearAgentSelectedTargetWebContents,
  getAllTrackedWebContents,
  getAgentSelectedTargetWebContentsId,
  rememberAgentSelectedTargetWebContents,
  rememberResolvedTargetWebContents,
} from '../targets/browser-harness-targets.ts'
import { getBrowserHarnessTurn } from '../rpc/browser-harness-turn-registry.ts'
import {
  browserTabRegistry,
  type BrowserTabControlResolution,
  type BrowserTabTargetSnapshot,
} from './browser-tab-registry.ts'

const AGENT_TABS_TIMEOUT_MS = 8_000
const AGENT_TABS_OPEN_RESOLVE_ATTEMPTS = 10
const AGENT_TABS_OPEN_RESOLVE_DELAY_MS = 100

type AgentTabsTurn = {
  lease?: SolAgentHostBrowserHarnessControlLease
  webContents: WebContents
}

function tabTargetWebContentsId(tab: AgentTabSnapshot | null | undefined): number | null {
  if (tab?.control?.status === 'ready') return tab.control.targetWebContentsId
  const id = Number(tab?.targetWebContentsId)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function unresolvedResponse(
  requestId: string,
  reason: string,
  code?: AgentTabsErrorCode,
): AgentTabsResponse {
  return {
    ok: false,
    requestId,
    ...(code ? { code } : {}),
    error: reason,
  }
}

export class AgentTabsController {
  private turnForContext(
    context: SolAgentHostBrowserHarnessContext | undefined,
    requestId: string,
  ): AgentTabsTurn | AgentTabsResponse {
    const lease = context?.controlLease
    const turn = getBrowserHarnessTurn(lease)
    if (!lease || !turn) {
      return unresolvedResponse(
        requestId,
        'Agent Tabs requires an active browser harness turn in a renderer window.',
        AGENT_TABS_ERROR_UNAVAILABLE,
      )
    }
    return { lease, webContents: turn.webContents }
  }

  private async sendRendererCommand(
    turn: AgentTabsTurn,
    payload: AgentTabsCommandPayload,
  ): Promise<AgentTabsResponse> {
    const requestId = `agent-tabs-${randomUUID()}`
    const command: AgentTabsCommand = {
      ...payload,
      requestId,
      ...(turn.lease ? { controlLease: turn.lease } : {}),
    }
    const channel = agentTabsReplyChannel(requestId)
    const timeoutMs = AGENT_TABS_TIMEOUT_MS

    return new Promise<AgentTabsResponse>((resolve) => {
      let settled = false
      const finish = (value: AgentTabsResponse): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        ipcMain.removeListener(channel, onReply)
        resolve(value)
      }
      const onReply = (event: IpcMainEvent, reply: AgentTabsResponse): void => {
        if (event.sender.id !== turn.webContents.id) return
        finish(reply)
      }
      const timer = setTimeout(() => {
        finish({
          ok: false,
          requestId,
          error: `Agent Tabs command timed out after ${timeoutMs}ms.`,
        })
      }, timeoutMs)
      timer.unref?.()
      ipcMain.on(channel, onReply)
      try {
        turn.webContents.send(AGENT_TABS_COMMAND_CHANNEL, command)
      } catch (error) {
        finish({
          ok: false,
          requestId,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    })
  }

  private rememberSelectedTarget(
    context: SolAgentHostBrowserHarnessContext | undefined,
    response: AgentTabsResponse,
  ): void {
    if (!response.ok) return
    const id = tabTargetWebContentsId(response.tab)
    if (id !== null) {
      rememberAgentSelectedTargetWebContents(context, id)
      rememberResolvedTargetWebContents(context, id)
    }
  }

  private async resolveOpenTarget(options: {
    payload: AgentTabsCommandPayload
    tab: AgentTabSnapshot
    before: BrowserTabTargetSnapshot
  }): Promise<BrowserTabControlResolution> {
    let last = browserTabRegistry.resolve({
      payload: options.payload,
      tab: options.tab,
      before: options.before,
      candidates: getAllTrackedWebContents(),
    })
    if (last.status === 'ready') return last

    for (let attempt = 1; attempt < AGENT_TABS_OPEN_RESOLVE_ATTEMPTS; attempt += 1) {
      await sleep(AGENT_TABS_OPEN_RESOLVE_DELAY_MS)
      last = browserTabRegistry.resolve({
        payload: options.payload,
        tab: options.tab,
        before: options.before,
        candidates: getAllTrackedWebContents(),
      })
      if (last.status === 'ready') return last
    }
    return last
  }

  private async rollbackOwnedTab(turn: AgentTabsTurn, tab: AgentTabSnapshot): Promise<AgentTabsResponse> {
    return this.sendRendererCommand(turn, {
      kind: 'release',
      tabId: tab.identity?.tabId ?? tab.tabId,
      browserTabId: tab.identity?.browserTabId ?? tab.browserTabId,
      closeOwned: true,
    })
  }

  async command(
    context: SolAgentHostBrowserHarnessContext | undefined,
    payload: AgentTabsCommandPayload,
  ): Promise<AgentTabsResponse> {
    const requestId = `agent-tabs-${randomUUID()}`
    const turn = this.turnForContext(context, requestId)
    if ('ok' in turn) return turn

    switch (payload.kind) {
      case 'claim':
        return this.claimWithTurn(context, turn, payload)
      case 'open':
        return this.openWithTurn(context, turn, payload)
      case 'list':
        return this.listWithTurn(context, turn)
      case 'release':
        return this.releaseWithTurn(context, turn, payload)
      case 'focus':
        return this.focusWithTurn(context, turn, payload)
      case 'resolve':
      case 'commitClaim':
        return this.sendRendererCommand(turn, payload)
    }
  }

  private async claimWithTurn(
    context: SolAgentHostBrowserHarnessContext | undefined,
    turn: AgentTabsTurn,
    payload: Extract<AgentTabsCommandPayload, { kind: 'claim' }>,
  ): Promise<AgentTabsResponse> {
    const resolveResponse = await this.sendRendererCommand(turn, {
      kind: 'resolve',
      tabId: payload.tabId,
      browserTabId: payload.browserTabId,
      targetId: payload.targetId,
      url: payload.url,
    })
    if (!resolveResponse.ok) return resolveResponse
    if (!resolveResponse.tab) {
      return unresolvedResponse(resolveResponse.requestId, 'Agent Tabs resolved no renderer tab to claim.')
    }

    browserTabRegistry.ingestRendererSnapshots(resolveResponse.tab)
    const target = browserTabRegistry.resolve({
      payload,
      tab: resolveResponse.tab,
      candidates: getAllTrackedWebContents(),
    })
    if (target.status !== 'ready') {
      return unresolvedResponse(
        resolveResponse.requestId,
        `Agent Tabs could not resolve a controllable browser target before claiming the tab: ${target.reason}`,
      )
    }

    const commitResponse = await this.sendRendererCommand(turn, {
      kind: 'commitClaim',
      tabId: payload.tabId ?? resolveResponse.tab.identity.tabId,
      browserTabId: payload.browserTabId ?? resolveResponse.tab.identity.browserTabId,
      targetId: payload.targetId,
      url: payload.url,
      resolvedTargetId: target.control.targetId,
      resolvedTargetWebContentsId: target.control.targetWebContentsId,
    })
    const response = browserTabRegistry.annotateResponse(commitResponse, target, {
      agentSelected: true,
    })
    this.rememberSelectedTarget(context, response)
    return response
  }

  private async openWithTurn(
    context: SolAgentHostBrowserHarnessContext | undefined,
    turn: AgentTabsTurn,
    payload: Extract<AgentTabsCommandPayload, { kind: 'open' }>,
  ): Promise<AgentTabsResponse> {
    const before = browserTabRegistry.snapshot(getAllTrackedWebContents())
    const openResponse = await this.sendRendererCommand(turn, payload)
    if (!openResponse.ok) return openResponse
    if (!openResponse.tab) {
      return unresolvedResponse(openResponse.requestId, 'Agent Tabs opened no renderer tab.')
    }

    browserTabRegistry.ingestRendererSnapshots(openResponse.tab)
    const target = await this.resolveOpenTarget({
      payload,
      tab: openResponse.tab,
      before,
    })
    if (target.status !== 'ready') {
      const rollbackResponse = await this.rollbackOwnedTab(turn, openResponse.tab)
      let rollbackError = ''
      if (!rollbackResponse.ok) {
        rollbackError = ` Rollback failed: ${rollbackResponse.error}`
        console.warn('[browser-harness:agent-tabs] rollback failed after unresolved open target', {
          requestId: openResponse.requestId,
          rollbackRequestId: rollbackResponse.requestId,
          tabId: openResponse.tab.identity?.tabId ?? openResponse.tab.tabId,
          browserTabId: openResponse.tab.identity?.browserTabId ?? openResponse.tab.browserTabId,
          error: rollbackResponse.error,
        })
      }
      return unresolvedResponse(
        openResponse.requestId,
        `Agent Tabs opened a tab but could not resolve a controllable browser target: ${target.reason}${rollbackError}`,
      )
    }

    const response = browserTabRegistry.annotateResponse(openResponse, target, {
      agentSelected: true,
    })
    this.rememberSelectedTarget(context, response)
    return response
  }

  private async listWithTurn(
    context: SolAgentHostBrowserHarnessContext | undefined,
    turn: AgentTabsTurn,
  ): Promise<AgentTabsResponse> {
    const rendererResponse = await this.sendRendererCommand(turn, { kind: 'list' })
    return browserTabRegistry.annotateList(
      rendererResponse,
      getAllTrackedWebContents(),
      getAgentSelectedTargetWebContentsId(context),
    )
  }

  private async focusWithTurn(
    context: SolAgentHostBrowserHarnessContext | undefined,
    turn: AgentTabsTurn,
    payload: Extract<AgentTabsCommandPayload, { kind: 'focus' }>,
  ): Promise<AgentTabsResponse> {
    const focusResponse = await this.sendRendererCommand(turn, payload)
    if (!focusResponse.ok || !focusResponse.tab) return focusResponse
    const target = browserTabRegistry.resolve({
      payload,
      tab: focusResponse.tab,
      candidates: getAllTrackedWebContents(),
    })
    const response = browserTabRegistry.annotateResponse(focusResponse, target, {
      agentSelected: target.status === 'ready',
    })
    this.rememberSelectedTarget(context, response)
    return response
  }

  private async releaseWithTurn(
    context: SolAgentHostBrowserHarnessContext | undefined,
    turn: AgentTabsTurn,
    payload: Extract<AgentTabsCommandPayload, { kind: 'release' }>,
  ): Promise<AgentTabsResponse> {
    const rendererResponse = await this.sendRendererCommand(turn, payload)
    if (rendererResponse.ok) {
      clearAgentSelectedTargetWebContents(context)
    }
    return rendererResponse
  }

  /**
   * Sends a renderer Agent Tabs command to an explicit shell WebContents,
   * outside any browser harness turn. Session lifecycle paths (conversation
   * disposal, idle cleanup) use this after the turn's lease is gone.
   */
  sendTo(webContents: WebContents, payload: AgentTabsCommandPayload): Promise<AgentTabsResponse> {
    if (webContents.isDestroyed()) {
      return Promise.resolve(unresolvedResponse(
        `agent-tabs-${randomUUID()}`,
        'Agent Tabs shell window is no longer available.',
        AGENT_TABS_ERROR_UNAVAILABLE,
      ))
    }
    return this.sendRendererCommand({ webContents }, payload)
  }

  /**
   * Raw renderer tab open for the session page factory: the renderer creates
   * and groups the tab and replies with its snapshot (including the native
   * browserTabId, which the factory resolves to a WebContents
   * deterministically). No registry resolution, no snapshot diffing.
   */
  async openOwnedTab(
    context: SolAgentHostBrowserHarnessContext | undefined,
    input: Omit<Extract<AgentTabsCommandPayload, { kind: 'open' }>, 'kind'>,
  ): Promise<AgentTabsResponse> {
    const requestId = `agent-tabs-${randomUUID()}`
    const turn = this.turnForContext(context, requestId)
    if ('ok' in turn) return turn
    return this.sendRendererCommand(turn, { kind: 'open', ...input })
  }

  list(context: SolAgentHostBrowserHarnessContext | undefined): Promise<AgentTabsResponse> {
    return this.command(context, { kind: 'list' })
  }

  open(
    context: SolAgentHostBrowserHarnessContext | undefined,
    input: Omit<Extract<AgentTabsCommandPayload, { kind: 'open' }>, 'kind'>,
  ): Promise<AgentTabsResponse> {
    return this.command(context, { kind: 'open', ...input })
  }

  claim(
    context: SolAgentHostBrowserHarnessContext | undefined,
    input: Omit<Extract<AgentTabsCommandPayload, { kind: 'claim' }>, 'kind'>,
  ): Promise<AgentTabsResponse> {
    return this.command(context, { kind: 'claim', ...input })
  }

  focus(
    context: SolAgentHostBrowserHarnessContext | undefined,
    input: Omit<Extract<AgentTabsCommandPayload, { kind: 'focus' }>, 'kind'>,
  ): Promise<AgentTabsResponse> {
    return this.command(context, { kind: 'focus', ...input })
  }

  release(
    context: SolAgentHostBrowserHarnessContext | undefined,
    input: Omit<Extract<AgentTabsCommandPayload, { kind: 'release' }>, 'kind'>,
  ): Promise<AgentTabsResponse> {
    return this.command(context, { kind: 'release', ...input })
  }
}

export const agentTabsController = new AgentTabsController()
