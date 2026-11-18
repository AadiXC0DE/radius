import type {
  AgentTabsCommand,
  AgentTabsResponse,
} from '@shared/tabs/agent-tabs'
import { agentTabOwnerId } from '@shared/tabs/agent-tabs'
import { isChatPageUrl, parseChatPageUrl } from '../../../../shared/chat/chat-url.ts'
import type { BrowserTab } from '@renderer/features/tabs/runtime/browser-tab-model'
import type { WebContentsHandle } from '@renderer/features/tabs/runtime/tab-manager'
import type { TabGroup } from '@renderer/features/tabs/groups/tab-groups'
import type { BrowserPopupOpenEvent } from '@renderer/features/tabs/popups/popup-events'
import { debugChatSend } from '@renderer/features/chat/debug/chat-send-debug-log'

import type { AgentTabsOwnershipStore } from './agent-tabs-ownership-store.ts'
import {
  agentTaskGroupTitle,
  claimableTabSnapshots,
  currentMembership,
  findAgentTaskGroup,
  parseTabId,
  snapshotTab,
} from './agent-tabs-snapshots.ts'

export type AgentTabsRuntime = {
  browser: { tabs: readonly BrowserTab[] }
  tabGroups: readonly TabGroup[]
  createTab: (url?: string, activate?: boolean) => Promise<number | null>
  closeTab: (tabId: number) => Promise<void>
  switchTab: (tabId: number) => Promise<void>
  getWebContentsById: (tabId: number | null | undefined) => WebContentsHandle | null
  materializeTab: (tabId: number) => Promise<WebContentsHandle | null>
  createGroupWithTab: (
    tabId: number,
    options?: { name?: string; kind?: TabGroup['kind']; managed?: boolean; collapsed?: boolean; pinned?: boolean },
  ) => string | null
  addTabToGroup: (tabId: number, groupId: string, tabIndex?: number) => void
  setTabPinned: (tabId: number, pinned: boolean) => void
  subscribePopupOpened: (listener: (event: BrowserPopupOpenEvent) => void) => () => void
}

type RuntimeProvider = () => AgentTabsRuntime

function blankMediaCapture(): BrowserTab['mediaCapture'] {
  return {
    capturingAudio: false,
    capturingVideo: false,
    capturingTab: false,
    capturingWindow: false,
    capturingDisplay: false,
    beingMirrored: false,
    beingCaptured: false,
  }
}

function fallbackTabFromWebContents(
  wc: WebContentsHandle,
  current: AgentTabsRuntime,
  options: { active?: boolean } = {},
): BrowserTab {
  const typed = wc as WebContentsHandle & {
    browserTabId?: number
    browserWindowId?: number
    openerTabId?: number
    getBrowserIdentity?: () => { browserTabId?: number; browserWindowId?: number }
  }
  let refreshedIdentity: { browserTabId?: number; browserWindowId?: number } | null = null
  try {
    refreshedIdentity = typed.getBrowserIdentity?.() ?? null
  } catch {
    refreshedIdentity = null
  }
  const browserTabId = typeof refreshedIdentity?.browserTabId === 'number' && refreshedIdentity.browserTabId > 0
    ? refreshedIdentity.browserTabId
    : typeof typed.browserTabId === 'number' && typed.browserTabId > 0
      ? typed.browserTabId
      : wc.id
  const browserWindowId = typeof refreshedIdentity?.browserWindowId === 'number' && refreshedIdentity.browserWindowId > 0
    ? refreshedIdentity.browserWindowId
    : typeof typed.browserWindowId === 'number' && typed.browserWindowId > 0
      ? typed.browserWindowId
      : -1
  const openerTabId = typeof typed.openerTabId === 'number' ? typed.openerTabId : -1
  return {
    tabId: wc.id,
    webContentsId: wc.id,
    openerTabId,
    browserTabId,
    browserOpenerTabId: openerTabId,
    browserWindowId,
    url: wc.url || '',
    title: wc.title || '',
    active: options.active ?? current.browser.tabs.some((tab) => tab.active && tab.tabId === wc.id),
    pinned: false,
    highlighted: false,
    groupId: -1,
    frozen: false,
    discarded: false,
    needsAttention: false,
    autoDiscardable: true,
    audible: false,
    muted: false,
    mediaCapture: blankMediaCapture(),
    loading: Boolean(wc.loading),
    loadProgress: wc.loading ? 0.1 : 1,
    canGoBack: Boolean(wc.canGoBack),
    canGoForward: Boolean(wc.canGoForward),
    devToolsOpened: false,
    favicons: [],
  }
}

function materializedTabFromWebContents(
  tab: BrowserTab,
  wc: WebContentsHandle,
  current: AgentTabsRuntime,
): BrowserTab {
  const live = fallbackTabFromWebContents(wc, current, { active: tab.active })
  return {
    ...tab,
    browserTabId: live.browserTabId,
    browserWindowId: live.browserWindowId,
    url: live.url || tab.url,
    title: live.title || tab.title,
    materialized: true,
    frozen: false,
    discarded: false,
  }
}

export class AgentTabsRendererService {
  private readonly runtimeProvider: RuntimeProvider
  private readonly ownership: AgentTabsOwnershipStore

  constructor(
    runtimeProvider: RuntimeProvider,
    ownership: AgentTabsOwnershipStore,
  ) {
    this.runtimeProvider = runtimeProvider
    this.ownership = ownership
  }

  private tabForCommand(command: AgentTabsCommand): BrowserTab | null {
    const state = this.runtimeProvider().browser
    const rawTabId = 'tabId' in command ? command.tabId : undefined
    const rawBrowserTabId = 'browserTabId' in command ? command.browserTabId : undefined
    const rawTargetId = 'targetId' in command ? command.targetId : undefined
    const rawUrl = 'url' in command ? command.url : undefined
    const tabId = parseTabId(rawTabId)
    const browserTabId = parseTabId(rawBrowserTabId)
    const targetId = parseTabId(rawTargetId)

    if (tabId !== null && browserTabId !== null) {
      const exact = state.tabs.find((tab) => (
        tab.tabId === tabId &&
        tab.browserTabId === browserTabId
      ))
      if (exact) return exact
    }
    if (tabId !== null) {
      const exact = state.tabs.find((tab) => tab.tabId === tabId)
      if (exact) return exact
      return state.tabs.find((tab) => tab.tabId === tabId) ?? null
    }
    if (browserTabId !== null) {
      return state.tabs.find((tab) => tab.browserTabId === browserTabId) ?? null
    }
    if (targetId !== null) {
      return state.tabs.find((tab) => (
        tab.browserTabId === targetId
      )) ?? null
    }
    if (typeof rawUrl === 'string' && rawUrl) {
      const matches = state.tabs.filter((tab) => tab.url === rawUrl)
      return matches.length === 1 ? matches[0] : null
    }
    return state.tabs.find((tab) => tab.active) ?? null
  }

  private tabByRendererId(tabId: number, options: { active?: boolean } = {}): BrowserTab | null {
    const current = this.runtimeProvider()
    const existing = current.browser.tabs.find((tab) => (
      tab.tabId === tabId ||
      tab.tabId === tabId
    ))
    if (existing) return existing
    const wc = current.getWebContentsById(tabId)
    return wc ? fallbackTabFromWebContents(wc, current, options) : null
  }

  private ensureAgentTaskGroup(tab: BrowserTab, rawGroupTitle: unknown): { groupId: string | null; title: string } {
    const current = this.runtimeProvider()
    const title = agentTaskGroupTitle(rawGroupTitle)
    if (tab.pinned) {
      current.setTabPinned(tab.tabId, false)
    }
    const existing = findAgentTaskGroup(current.tabGroups, title)
    if (existing) {
      current.addTabToGroup(tab.tabId, existing.id)
      return { groupId: existing.id, title }
    }
    return {
      groupId: current.createGroupWithTab(tab.tabId, {
        name: title,
        kind: 'agent',
        managed: true,
        // Collapsed while the agent works — the task title stays visible
        // without expanding all background agent activity into the strip.
        collapsed: true,
      }),
      title,
    }
  }

  private ownerId(command: AgentTabsCommand): string {
    return command.ownerId || agentTabOwnerId(command.controlLease) || 'legacy'
  }

  private responseForTab(
    requestId: string,
    tab: BrowserTab | null,
    overrideGroupId?: string | null,
  ): AgentTabsResponse {
    if (!tab) return { ok: false, requestId, error: 'Agent Tabs could not resolve the requested tab.' }
    const current = this.runtimeProvider()
    const groupId = overrideGroupId ?? currentMembership(current.tabGroups, tab.tabId)?.groupId ?? null
    const ownership = this.ownership.ownership(tab.tabId)
    return { ok: true, requestId, tab: snapshotTab(tab, groupId, ownership) }
  }

  private listTabs(requestId: string): AgentTabsResponse {
    const current = this.runtimeProvider()
    return {
      ok: true,
      requestId,
      tabs: claimableTabSnapshots(
        current.browser.tabs,
        current.tabGroups,
        (tabId) => this.ownership.ownership(tabId),
        (url) => parseChatPageUrl(url) !== null,
        (url) => isChatPageUrl(url) && parseChatPageUrl(url) === null,
      ),
    }
  }

  async handleCommand(command: AgentTabsCommand): Promise<AgentTabsResponse> {
    const current = this.runtimeProvider()
    const requestId = command.requestId
    switch (command.kind) {
      case 'resolve': {
        return this.responseForTab(requestId, this.tabForCommand(command))
      }
      case 'open': {
        const activate = command.background === false
        const tabId = await current.createTab(command.url, activate)
        const tab = tabId === null ? null : this.tabByRendererId(tabId, { active: activate })
        if (!tab) return { ok: false, requestId, error: 'Agent Tabs could not open a browser tab.' }
        const { groupId, title } = this.ensureAgentTaskGroup(tab, command.groupTitle)
        this.ownership.set(tab.tabId, {
          ownership: 'owned',
          controlLease: command.controlLease,
          groupTitle: title,
          controlState: 'active',
        }, this.ownerId(command))
        return this.responseForTab(requestId, tab, groupId)
      }
      case 'claim': {
        return {
          ok: false,
          requestId,
          error: 'Agent Tabs claim must be resolved and committed by the main-process Agent Tabs service.',
        }
      }
      case 'commitClaim': {
        const tab = this.tabForCommand(command)
        if (!tab) return { ok: false, requestId, error: 'Agent Tabs could not find a matching tab to claim.' }
        const wc = await current.materializeTab(tab.tabId)
        if (!wc) {
          return {
            ok: false,
            requestId,
            error: 'Agent Tabs could not materialize the requested background tab without focusing it.',
          }
        }
        // Restored on-demand tabs can remain frozen after their holder is
        // materialized. Claiming is an explicit demand signal: thaw this exact
        // page so its deferred navigation and CDP target can run, without
        // switching or focusing the tab.
        const materialized = wc as WebContentsHandle & {
          frozen?: boolean
          setFrozen?: (frozen: boolean) => boolean
        }
        if (materialized.frozen === true) materialized.setFrozen?.(false)
        const materializedTab = materializedTabFromWebContents(tab, wc, current)
        const ownerId = this.ownerId(command)
        const existing = this.ownership.get(tab.tabId, ownerId)
        if (!existing) {
          this.ownership.set(tab.tabId, { ownership: 'borrowed', controlState: 'active', controlLease: command.controlLease }, ownerId)
        } else if (existing.controlState !== 'active') {
          this.ownership.set(tab.tabId, { ...existing, controlState: 'active', controlLease: command.controlLease }, ownerId)
        }
        return this.responseForTab(requestId, materializedTab)
      }
      case 'release': {
        const tab = this.tabForCommand(command)
        if (!tab) return { ok: false, requestId, error: 'Agent Tabs could not find a matching tab to release.' }
        const record = this.ownership.delete(tab.tabId, this.ownerId(command))
        if (record?.ownership === 'borrowed') {
          return this.responseForTab(requestId, tab)
        } else if (record?.ownership === 'owned' && command.closeOwned && !this.ownership.get(tab.tabId)) {
          await current.closeTab(tab.tabId)
          return { ok: true, requestId, tab: null }
        }
        return this.responseForTab(requestId, tab)
      }
      case 'setControlState': {
        const claimedBefore = [...this.ownership.claimedTabIds()]
        this.ownership.setOwnerControlState(this.ownerId(command), command.state)
        debugChatSend('agent-tabs-renderer:set-control-state', {
          ownerKey: this.ownerId(command).replace(/:[^:]+$/, ':<redacted>'),
          state: command.state,
          claimedBefore,
          claimedAfter: [...this.ownership.claimedTabIds()],
        })
        return { ok: true, requestId }
      }
      case 'releaseOwner': {
        const claimedBefore = [...this.ownership.claimedTabIds()]
        this.ownership.deleteOwner(this.ownerId(command))
        debugChatSend('agent-tabs-renderer:release-owner', {
          ownerKey: this.ownerId(command).replace(/:[^:]+$/, ':<redacted>'),
          claimedBefore,
          claimedAfter: [...this.ownership.claimedTabIds()],
        })
        return { ok: true, requestId }
      }
      case 'list':
        return this.listTabs(requestId)
      default:
        return { ok: false, requestId, error: 'Unsupported Agent Tabs command.' }
    }
  }

  handlePopupOpened(event: BrowserPopupOpenEvent): void {
    const source = this.ownership.get(event.sourceTabId)
    if (!source) return
    const tab = this.tabByRendererId(event.tabId)
    if (!tab) return
    this.ownership.copyOwners(event.sourceTabId, tab.tabId)
    if (source.ownership === 'owned') {
      this.ensureAgentTaskGroup(tab, source.groupTitle)
    }
  }
}
