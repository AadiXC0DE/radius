import type { BrowserShellBrowserViewContext } from '@shared/chat/contracts'
import type { BrowserShellHostBrowserTab } from '@renderer/features/chat/host/browser-shell-chat-host-state'
import {
  rendererChatConversationService,
  type RendererChatConversationService,
} from '@renderer/features/chat/host/renderer-chat-conversation-service'
import {
  rendererProfilesStore,
  type RendererProfilesStore,
} from '@renderer/features/profiles/state/renderer-profiles-store'
import type { NativeBrowserShellTabsSource } from '@renderer/features/native-shell/native-browser-shell-tabs-source'
import {
  DEFAULT_CHAT_CHROME_TITLE,
  getBrowserShellWindowTitle,
  getBrowserTabChromeTitle,
} from '@renderer/features/tabs/lib/browser-tab-title'
import type { TabSlotView } from '@renderer/features/tabs/lib/tab-slots'
import {
  registerTabDestroyedCleanup,
} from '@renderer/features/tabs/state/tab-destroyed-cleanup'
import { getCachedFaviconDataUri } from '@renderer/shared/lib/favicon-cache'
import type { BrowserTab } from './browser-tab-model'

type ChatBrowserStateSource = Pick<NativeBrowserShellTabsSource, 'getSnapshot' | 'subscribe'>

type ChatBrowserStateConversations = Pick<
  RendererChatConversationService,
  | 'removeBrowserTab'
  | 'setActiveBrowserTabContext'
  | 'setActiveBrowserViewContext'
  | 'syncBrowserTabs'
>

export interface RendererChatBrowserStateHost {
  registerTabDestroyedCleanup: (
    tabId: number,
    cleanupKey: string,
    cleanup: () => void,
  ) => void
  setWindowTitle: (title: string) => void
}

export function browserHostTabFromBrowserTab(tab: BrowserTab): BrowserShellHostBrowserTab {
  const rawFavicon = tab.favicons?.[0]
  return {
    tabId: tab.tabId,
    title: getBrowserTabChromeTitle(tab),
    url: tab.url,
    favicon: rawFavicon ? getCachedFaviconDataUri(rawFavicon) : undefined,
    active: tab.active,
  }
}

export function browserViewContextFromTabSlots(
  tabSlots: readonly TabSlotView[],
  activeTabId: number | null,
  focusedCellId: string | null,
): BrowserShellBrowserViewContext | null {
  const focusedSlot = focusedCellId
    ? tabSlots.find((slot) => slot.leaves.some((leaf) => leaf.id === focusedCellId))
    : null
  const activeSlot = focusedSlot
    ?? tabSlots.find((slot) => slot.active)
    ?? (activeTabId === null
      ? null
      : tabSlots.find((slot) => slot.leaves.some((leaf) => leaf.tabId === activeTabId)))
    ?? null
  if (!activeSlot) return null

  const visibleBrowserTabIds: number[] = []
  for (const leaf of activeSlot.leaves) {
    if (!visibleBrowserTabIds.includes(leaf.tabId)) visibleBrowserTabIds.push(leaf.tabId)
  }
  if (visibleBrowserTabIds.length === 0) return null

  const activeTabIsVisible = activeTabId !== null && visibleBrowserTabIds.includes(activeTabId)
  const focusedLeaf = focusedCellId
    ? activeSlot.leaves.find((leaf) => leaf.id === focusedCellId)
    : undefined
  return {
    id: `tab-slot:${activeSlot.slotId}`,
    slotId: activeSlot.slotId,
    focusedBrowserTabId: focusedLeaf?.tabId ?? (
      activeTabIsVisible ? activeTabId : visibleBrowserTabIds[0] ?? null
    ),
    visibleBrowserTabIds,
  }
}

/**
 * Projects Electron-owned tab and split state into the renderer chat model.
 *
 * This service owns synchronization lifetime only. It never edits tab order,
 * selection, or split state; every refresh re-reads the authoritative source.
 */
export class RendererChatBrowserStateService {
  private owner: object | null = null
  private source: ChatBrowserStateSource | null = null
  private unsubscribeSource: (() => void) | null = null
  private unsubscribeProfiles: (() => void) | null = null

  constructor(
    private readonly profiles: Pick<RendererProfilesStore, 'getSnapshot' | 'subscribe'> =
      rendererProfilesStore,
    private readonly conversations: ChatBrowserStateConversations =
      rendererChatConversationService,
    private readonly host: RendererChatBrowserStateHost = {
      registerTabDestroyedCleanup,
      setWindowTitle: (title) => {
        if (typeof document !== 'undefined') document.title = title
      },
    },
  ) {}

  bind(owner: object, source: ChatBrowserStateSource): void {
    if (this.owner !== owner || this.source !== source) this.stop()
    this.owner = owner
    this.source = source
    if (!this.unsubscribeSource) this.unsubscribeSource = source.subscribe(this.refresh)
    if (!this.unsubscribeProfiles) this.unsubscribeProfiles = this.profiles.subscribe(this.refresh)
    this.refresh()
  }

  release(owner: object): boolean {
    if (this.owner !== owner) return false
    this.stop()
    return true
  }

  private readonly refresh = (): void => {
    const snapshot = this.source?.getSnapshot()
    if (!snapshot) return
    const activeTab = snapshot.activeTabId === null
      ? snapshot.tabs.find((tab) => tab.active) ?? null
      : snapshot.tabs.find((tab) => tab.tabId === snapshot.activeTabId) ?? null
    const activeTabId = snapshot.activeTabId ?? activeTab?.tabId ?? null
    const browserViewContext = browserViewContextFromTabSlots(
      snapshot.tabSlots,
      activeTabId,
      snapshot.splitLayout.focusedCellId,
    )

    this.conversations.syncBrowserTabs(snapshot.tabs.map(browserHostTabFromBrowserTab))
    for (const tab of snapshot.tabs) {
      this.host.registerTabDestroyedCleanup(
        tab.tabId,
        'chat-host:remove-browser-tab',
        () => this.conversations.removeBrowserTab(tab.tabId),
      )
    }
    this.host.setWindowTitle(getBrowserShellWindowTitle(activeTab))
    this.conversations.setActiveBrowserViewContext(browserViewContext)
    if (activeTabId === null) return
    this.conversations.setActiveBrowserTabContext({
      browserTabId: activeTabId,
      profileId: this.profiles.getSnapshot().currentProfile?.id ?? null,
      label: getBrowserTabChromeTitle(activeTab, DEFAULT_CHAT_CHROME_TITLE),
    })
  }

  private stop(): void {
    this.unsubscribeSource?.()
    this.unsubscribeProfiles?.()
    this.unsubscribeSource = null
    this.unsubscribeProfiles = null
    this.owner = null
    this.source = null
  }
}

export const rendererChatBrowserStateService = new RendererChatBrowserStateService()
