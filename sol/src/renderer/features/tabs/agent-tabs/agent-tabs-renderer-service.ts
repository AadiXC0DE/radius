import type {
  AgentTabsCommand,
  AgentTabsResponse,
} from '@shared/tabs/agent-tabs'
import { parseChatPageUrl } from '../../../../shared/chat/chat-url.ts'
import type { BrowserState, BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type { WebContentsHandle } from '@renderer/features/tabs/runtime/tab-manager'
import type { TabGroup } from '@renderer/features/tabs/groups/tab-groups'
import type { BrowserPopupOpenEvent } from '@renderer/features/tabs/popups/popup-events'

import type { AgentTabRecord, AgentTabsOwnershipStore } from './agent-tabs-ownership-store.ts'
import {
  AGENT_TABS_GROUP_NAME,
  claimableTabSnapshots,
  currentMembership,
  findAgentGroup,
  parseTabId,
  snapshotTab,
} from './agent-tabs-snapshots.ts'

export type AgentTabsRuntime = {
  browser: BrowserState
  tabGroups: TabGroup[]
  createTab: (url?: string, activate?: boolean) => Promise<number | null>
  closeTab: (tabId: number) => Promise<void>
  switchTab: (tabId: number) => Promise<void>
  getWebContentsById: (tabId: number | null | undefined) => WebContentsHandle | null
  createGroupWithTab: (
    tabId: number,
    options?: { name?: string; kind?: TabGroup['kind']; managed?: boolean; collapsed?: boolean; pinned?: boolean },
  ) => string | null
  addTabToGroup: (tabId: number, groupId: string, tabIndex?: number) => void
  restoreTabGroupMembership: (tabId: number, target: ReturnType<typeof currentMembership>) => void
  setTabGroupPinned: (groupId: string, pinned: boolean) => void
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
  }
  const browserTabId = typeof typed.browserTabId === 'number' && typed.browserTabId > 0
    ? typed.browserTabId
    : wc.id
  const browserWindowId = typeof typed.browserWindowId === 'number' && typed.browserWindowId > 0
    ? typed.browserWindowId
    : -1
  const openerTabId = typeof typed.openerTabId === 'number' ? typed.openerTabId : -1
  return {
    tabId: wc.id,
    openerTabId,
    webContentsId: wc.id,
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
      return state.tabs.find((tab) => tab.webContentsId === tabId) ?? null
    }
    if (browserTabId !== null) {
      return state.tabs.find((tab) => tab.browserTabId === browserTabId) ?? null
    }
    if (targetId !== null) {
      return state.tabs.find((tab) => (
        tab.webContentsId === targetId ||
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
      tab.webContentsId === tabId
    ))
    if (existing) return existing
    const wc = current.getWebContentsById(tabId)
    return wc ? fallbackTabFromWebContents(wc, current, options) : null
  }

  private ensureAgentGroup(tab: BrowserTab): string | null {
    const current = this.runtimeProvider()
    if (tab.pinned) {
      current.setTabPinned(tab.tabId, false)
    }
    const existing = findAgentGroup(current.tabGroups)
    if (existing) {
      if (!existing.pinned) {
        current.setTabGroupPinned(existing.id, true)
      }
      current.addTabToGroup(tab.tabId, existing.id)
      return existing.id
    }
    return current.createGroupWithTab(tab.tabId, {
      name: AGENT_TABS_GROUP_NAME,
      kind: 'agent',
      managed: true,
      // Collapsed while the agent works — the user can expand to watch live
      // or audit afterwards without the strip filling with agent activity.
      collapsed: true,
      pinned: true,
    })
  }

  /**
   * Put a released borrowed tab back where the claim found it. The original
   * group may have been pruned while the tab was claimed (claiming its only
   * tab emptied it); in that case rebuild the group from the claim-time
   * snapshot instead of restoring into a groupId that no longer exists.
   * Returns the groupId the tab ends up in, if any.
   */
  private restoreBorrowedMembership(tabId: number, record: AgentTabRecord): string | null {
    const current = this.runtimeProvider()
    const target = record.previousMembership
    if (!target) {
      current.restoreTabGroupMembership(tabId, null)
      return null
    }
    if (current.tabGroups.some((group) => group.id === target.groupId)) {
      current.restoreTabGroupMembership(tabId, target)
      return target.groupId
    }
    if (record.previousGroup) {
      return current.createGroupWithTab(tabId, {
        name: record.previousGroup.name,
        kind: record.previousGroup.kind,
        managed: false,
        collapsed: record.previousGroup.collapsed,
        pinned: record.previousGroup.pinned,
      })
    }
    current.restoreTabGroupMembership(tabId, null)
    return null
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
        const groupId = this.ensureAgentGroup(tab)
        this.ownership.set(tab.tabId, { ownership: 'owned', previousMembership: null, previousGroup: null, previousPinned: false })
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
        const existing = this.ownership.get(tab.tabId)
        if (!existing) {
          const previousMembership = currentMembership(current.tabGroups, tab.tabId)
          const previousGroup = previousMembership
            ? current.tabGroups.find((group) => group.id === previousMembership.groupId) ?? null
            : null
          this.ownership.set(tab.tabId, {
            ownership: 'borrowed',
            previousMembership,
            // Snapshot enough of the group to recreate it: claiming its only
            // tab empties and prunes it, so release may need to rebuild.
            previousGroup: previousGroup
              ? {
                  name: previousGroup.name,
                  kind: previousGroup.kind,
                  collapsed: previousGroup.collapsed,
                  pinned: previousGroup.pinned,
                }
              : null,
            previousPinned: tab.pinned,
          })
        }
        const groupId = this.ensureAgentGroup(tab)
        return this.responseForTab(requestId, tab, groupId)
      }
      case 'focus': {
        const tab = this.tabForCommand(command)
        if (!tab) return { ok: false, requestId, error: 'Agent Tabs could not find a matching tab to focus.' }
        await current.switchTab(tab.tabId)
        return this.responseForTab(requestId, { ...tab, active: true })
      }
      case 'release': {
        const tab = this.tabForCommand(command)
        if (!tab) return { ok: false, requestId, error: 'Agent Tabs could not find a matching tab to release.' }
        const record = this.ownership.delete(tab.tabId)
        if (record?.ownership === 'borrowed') {
          const restoredGroupId = this.restoreBorrowedMembership(tab.tabId, record)
          if (record.previousPinned) {
            current.setTabPinned(tab.tabId, true)
          }
          return this.responseForTab(
            requestId,
            tab,
            record.previousPinned ? null : restoredGroupId,
          )
        } else if (record?.ownership === 'owned' && command.closeOwned) {
          await current.closeTab(tab.tabId)
          return { ok: true, requestId, tab: null }
        }
        return this.responseForTab(requestId, tab)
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
    this.ownership.set(tab.tabId, {
      ownership: source.ownership,
      previousMembership: null,
      previousGroup: null,
      previousPinned: false,
    })
    this.ensureAgentGroup(tab)
  }
}
