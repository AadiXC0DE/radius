import { rendererChatRuntimeService } from '@renderer/features/chat/host/renderer-chat-runtime-service'
import type {
  NativeBrowserShellTabsSource,
  NativeBrowserShellTabsSourceSnapshot,
} from '@renderer/features/native-shell/native-browser-shell-tabs-source'
import { isChatPageUrl } from '@shared/chat/chat-url'

import {
  wireContentFetchIntoTabManager,
  type WireContentFetchOptions,
} from './wired-into-tab-manager'

type ContentFetchTabsSource = Pick<NativeBrowserShellTabsSource, 'getSnapshot' | 'subscribe'>

export interface RendererContentFetchDependencies {
  prefetchHint: (request: {
    tabId: string
    url: string
    reason: 'chat-context'
  }) => void
  wire: (options: WireContentFetchOptions) => () => void
  /**
   * Whether the chat in this tab is given page content with its prompt. Chats
   * whose agent reads pages with its own tools have no use for a prefetch.
   */
  chatReadsPageContent: (chatTabId: number) => boolean
  setTimer: (callback: () => void, delayMs: number) => unknown
  clearTimer: (timer: unknown) => void
}

const DEFAULT_DEPENDENCIES: RendererContentFetchDependencies = {
  prefetchHint: (request) => {
    window.browserShell?.contentFetch?.prefetchHint?.(request)
  },
  wire: wireContentFetchIntoTabManager,
  chatReadsPageContent: (chatTabId) => (
    rendererChatRuntimeService.getRuntimeSelectionForTab(chatTabId).provider === 'pi'
  ),
  setTimer: (callback, delayMs) => setTimeout(callback, delayMs),
  clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
}

/**
 * Tabs change in bursts (a navigation is several updates, a client-side
 * route change can be many). Prefetch waits for them to stop.
 */
export const PREFETCH_SETTLE_MS = 750

type PrefetchSnapshot = Pick<NativeBrowserShellTabsSourceSnapshot, 'activeTabId' | 'tabs'>
  & Partial<Pick<NativeBrowserShellTabsSourceSnapshot, 'tabSlots'>>

function isWebUrl(url: string): boolean {
  return /^https?:\/\//i.test(url)
}

/**
 * The pages worth reading ahead of a chat turn: loaded web pages on screen
 * next to a chat that will be given their content. A page nobody is chatting
 * beside is not read, and neither is one that is still loading.
 */
export function prefetchCandidates(
  snapshot: PrefetchSnapshot,
  chatReadsPageContent: (chatTabId: number) => boolean,
): Array<{ tabId: number; url: string }> {
  const activeSlot = snapshot.tabSlots?.find((slot) => slot.active)
  const visibleTabIds = activeSlot
    ? activeSlot.leaves.map((leaf) => leaf.tabId)
    : snapshot.activeTabId === null || snapshot.activeTabId === undefined ? [] : [snapshot.activeTabId]
  const visibleTabs = visibleTabIds.flatMap((tabId) => {
    const tab = snapshot.tabs.find((candidate) => candidate.tabId === tabId)
    return tab ? [tab] : []
  })
  const chatBesidePage = visibleTabs.some((tab) => (
    isChatPageUrl(tab.url) && chatReadsPageContent(tab.tabId)
  ))
  if (!chatBesidePage) return []
  return visibleTabs.flatMap((tab) => {
    const url = tab.url?.trim() ?? ''
    if (!isWebUrl(url) || tab.loading || tab.discarded) return []
    return [{ tabId: tab.tabId, url }]
  })
}

/** Owns page-extraction registration and chat-context prefetch outside React. */
export class RendererContentFetchService {
  private owner: object | null = null
  private source: ContentFetchTabsSource | null = null
  private unsubscribeSource: (() => void) | null = null
  private unwire: (() => void) | null = null
  private settleTimer: unknown = null
  /** `tabId\nurl` of the pages already hinted while they stayed candidates. */
  private hinted = new Set<string>()

  constructor(private readonly dependencies = DEFAULT_DEPENDENCIES) {}

  bind(owner: object, source: ContentFetchTabsSource): void {
    if (this.owner === owner && this.source === source) {
      this.schedulePrefetch()
      return
    }

    this.stop()
    this.owner = owner
    this.source = source
    this.unwire = this.dependencies.wire({
      getWebContentsById: (tabId) => {
        const snapshot = this.currentSnapshot(owner)
        return snapshot?.getWebContentsById(tabId) ?? null
      },
      getCurrentState: (tabId) => {
        const tab = this.currentSnapshot(owner)?.tabs.find((candidate) => (
          candidate.tabId === tabId
        ))
        return tab ? { url: tab.url ?? '', title: tab.displayTitle || tab.title || '' } : null
      },
    })
    this.unsubscribeSource = source.subscribe(this.schedulePrefetch)
    this.schedulePrefetch()
  }

  release(owner: object): boolean {
    if (this.owner !== owner) return false
    this.stop()
    return true
  }

  private currentSnapshot(owner: object) {
    return this.owner === owner ? this.source?.getSnapshot() ?? null : null
  }

  private readonly schedulePrefetch = (): void => {
    if (this.settleTimer !== null) this.dependencies.clearTimer(this.settleTimer)
    this.settleTimer = this.dependencies.setTimer(() => {
      this.settleTimer = null
      this.publishPrefetch()
    }, PREFETCH_SETTLE_MS)
  }

  private publishPrefetch(): void {
    const snapshot = this.source?.getSnapshot()
    if (!snapshot) return
    const current = new Set<string>()
    for (const tab of prefetchCandidates(snapshot, this.dependencies.chatReadsPageContent)) {
      const key = `${tab.tabId}\n${tab.url}`
      current.add(key)
      if (this.hinted.has(key)) continue
      this.dependencies.prefetchHint({
        tabId: `tab:${tab.tabId}`,
        url: tab.url,
        reason: 'chat-context',
      })
    }
    // A page that stops being a candidate is hinted again when it returns.
    // Main answers that from its stored read unless the page has changed.
    this.hinted = current
  }

  private stop(): void {
    this.unsubscribeSource?.()
    this.unsubscribeSource = null
    this.unwire?.()
    this.unwire = null
    if (this.settleTimer !== null) this.dependencies.clearTimer(this.settleTimer)
    this.settleTimer = null
    this.hinted = new Set()
    this.owner = null
    this.source = null
  }
}

export const rendererContentFetchService = new RendererContentFetchService()
