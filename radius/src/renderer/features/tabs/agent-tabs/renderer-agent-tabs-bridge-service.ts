import type { AgentTabsCommand, AgentTabsResponse } from '@shared/tabs/agent-tabs'
import { agentTabsOwnershipStore, type AgentTabsOwnershipStore } from './agent-tabs-ownership-store'
import {
  AgentTabsRendererService,
  type AgentTabsRuntime,
} from './agent-tabs-renderer-service'

export interface RendererAgentTabsCommandSource {
  available: () => boolean
  subscribe: (
    handler: (command: AgentTabsCommand) => Promise<AgentTabsResponse> | AgentTabsResponse,
  ) => () => void
}

function windowCommandSource(): RendererAgentTabsCommandSource {
  return {
    available: () => (
      typeof window !== 'undefined'
      && typeof window.browserShell?.agentTabs?.onCommand === 'function'
    ),
    subscribe: (handler) => window.browserShell.agentTabs.onCommand(handler),
  }
}

/** Owns the renderer-window Agent Tabs command and popup subscriptions. */
export class RendererAgentTabsBridgeService {
  private owner: object | null = null
  private runtime: AgentTabsRuntime | null = null
  private service: AgentTabsRendererService | null = null
  private unsubscribeCommand: (() => void) | null = null
  private unsubscribePopupOpened: (() => void) | null = null

  constructor(
    private readonly commands: RendererAgentTabsCommandSource = windowCommandSource(),
    private readonly ownership: AgentTabsOwnershipStore = agentTabsOwnershipStore,
  ) {}

  bind(owner: object, runtime: AgentTabsRuntime): void {
    if (!this.commands.available()) {
      if (this.owner) this.stop()
      return
    }
    const shouldRestart = this.owner !== owner
      || this.runtime?.subscribePopupOpened !== runtime.subscribePopupOpened
    if (shouldRestart) {
      this.stop()
      this.owner = owner
      this.runtime = runtime
      this.service = new AgentTabsRendererService(() => {
        if (!this.runtime) throw new Error('Agent Tabs runtime is unavailable.')
        return this.runtime
      }, this.ownership)
      this.unsubscribeCommand = this.commands.subscribe((command) => {
        if (this.owner !== owner || !this.service) {
          return {
            ok: false,
            requestId: command.requestId,
            error: 'Agent Tabs runtime is unavailable.',
          }
        }
        return this.service.handleCommand(command)
      })
      this.unsubscribePopupOpened = runtime.subscribePopupOpened((event) => {
        if (this.owner === owner) this.service?.handlePopupOpened(event)
      })
      return
    }
    this.runtime = runtime
  }

  /** Bring the tab hosting `webContentsId` to the front if this window owns it. */
  async focusTabByWebContentsId(webContentsId: number): Promise<boolean> {
    const tab = this.runtime?.browser.tabs.find((candidate) => candidate.webContentsId === webContentsId)
    if (!this.runtime || !tab) return false
    await this.runtime.switchTab(tab.tabId)
    return true
  }

  release(owner: object): boolean {
    if (this.owner !== owner) return false
    this.stop()
    return true
  }

  private stop(): void {
    this.unsubscribeCommand?.()
    this.unsubscribePopupOpened?.()
    this.unsubscribeCommand = null
    this.unsubscribePopupOpened = null
    this.service = null
    this.runtime = null
    this.owner = null
  }
}

export const rendererAgentTabsBridgeService = new RendererAgentTabsBridgeService()
