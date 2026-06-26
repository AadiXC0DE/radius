import type {
  SplitWithTabMenuAction,
  SplitWithTabMenuShowResponse,
} from '../../../../shared/split-with-tab/contracts.ts'
import type { TabHoverCardButtonAction } from '../../../../shared/tab-hover-card/contracts.ts'
import type { BrowserShellBrowserViewContext } from '../../../../shared/chat/contracts.ts'
import { isBookmarkableUrl } from '../../bookmarks/lib/url.ts'
import {
  getBrowserTabChromeTitle,
  type BrowserTabChromeTitleLike,
} from './browser-tab-title.ts'

export const ROOT_BOOKMARKS_BAR_ID = '1'
export const SPLIT_MENU_HOVER_DELAY_MS = 650
export const HOVER_CARD_SPLIT_BUTTON_ID = 'split'
export const LEGACY_HOVER_CARD_SPLIT_BUTTON_ID = 'book'

export type HoverCardBookmarkNode = {
  id: string
  url?: string
}

export type HoverCardBookmarksNamespace = {
  search: (query: string) => Promise<HoverCardBookmarkNode[]>
  create: (details: {
    parentId?: string
    title: string
    url?: string
  }) => Promise<HoverCardBookmarkNode>
  remove: (id: string) => Promise<void>
}

export type HoverCardBookmarksHost = {
  bookmarks?: HoverCardBookmarksNamespace
}

export type HoverCardActionTab = BrowserTabChromeTitleLike & {
  favicons?: readonly string[]
  pinned?: boolean
  tabId: number
  url?: string | null
}

export type HoverCardActionEvent = {
  action: TabHoverCardButtonAction
  buttonId: string
  tabId: number
}

export type HoverCardActionSlot = {
  slotId: string
  active?: boolean
  leaves: readonly { tabId: number }[]
}

export type HoverCardActionDispatcher<Event extends HoverCardActionEvent = HoverCardActionEvent> = {
  clearSplitMenuTimer: () => void
  getTabs: () => readonly HoverCardActionTab[]
  getTabSlots: () => readonly HoverCardActionSlot[]
  getWebContentsById: (tabId: number) => HoverCardBookmarksHost | null
  hideOpenSplitMenu: () => void
  openDocked: (prompt: undefined, tabId: number, browserViewContext?: BrowserShellBrowserViewContext | null) => void
  scheduleSplitMenu: (event: Event) => void
  setActiveTab: (tabId: number) => Promise<void> | void
  setTabPinned: (tabId: number, pinned: boolean) => void
  splitSourceWithActiveTab: (sourceTabId: number) => Promise<void> | void
  splitSourceWithNewTab: (sourceTabId: number) => Promise<void> | void
}

export type SplitWithTabMenuEntry = {
  active: false
  faviconDataUri: string | null
  tabId: number
  title: string
  url: string
}

export type SplitWithTabMenuSlot = {
  leaves: readonly { tabId: number }[]
}

function normalizeExcludedTabIds(tabIds: ReadonlySet<number> | readonly number[]): ReadonlySet<number> {
  if (typeof (tabIds as ReadonlySet<number>).has === 'function') {
    return tabIds as ReadonlySet<number>
  }
  return new Set(tabIds as readonly number[])
}

export function browserViewContextForTab(
  tabId: number,
  tabSlots: readonly HoverCardActionSlot[],
): BrowserShellBrowserViewContext | null {
  const slot = tabSlots.find((candidate) => candidate.leaves.some((leaf) => leaf.tabId === tabId)) ?? null
  if (!slot) return null
  const visibleBrowserTabIds = slot.leaves
    .map((leaf) => leaf.tabId)
    .filter((candidate, index, all) => all.indexOf(candidate) === index)
  if (visibleBrowserTabIds.length === 0) return null
  return {
    id: `tab-slot:${slot.slotId}`,
    slotId: slot.slotId,
    focusedBrowserTabId: tabId,
    visibleBrowserTabIds,
  }
}

export function splitTabIdsForSourceTab(
  sourceTabId: number,
  tabSlots: readonly SplitWithTabMenuSlot[],
): ReadonlySet<number> {
  const sourceSlot = tabSlots.find((slot) =>
    slot.leaves.some((leaf) => leaf.tabId === sourceTabId)
  )
  if (!sourceSlot || sourceSlot.leaves.length <= 1) return new Set([sourceTabId])
  return new Set(sourceSlot.leaves.map((leaf) => leaf.tabId))
}

export function shouldDirectSplitOpenNewTab(
  sourceTabId: number,
  tabSlots: readonly HoverCardActionSlot[],
  activeTabId: number | null,
): boolean {
  const sourceSlot = tabSlots.find((slot) =>
    slot.leaves.some((leaf) => leaf.tabId === sourceTabId)
  )
  if (!sourceSlot) {
    return activeTabId === sourceTabId
  }
  return sourceSlot.active === true
}

export function isSplitHoverCardButtonId(buttonId: string): boolean {
  return buttonId === HOVER_CARD_SPLIT_BUTTON_ID ||
    buttonId === LEGACY_HOVER_CARD_SPLIT_BUTTON_ID
}

export function canChatWithTab(tab: HoverCardActionTab | null): boolean {
  return Boolean(tab)
}

export async function toggleBookmarkForTab(
  host: HoverCardBookmarksHost | null,
  tab: HoverCardActionTab | null,
): Promise<void> {
  const ns = host?.bookmarks ?? null
  const url = tab?.url?.trim() ?? ''
  if (!ns || !tab || !url || !isBookmarkableUrl(url)) return

  try {
    const matches = await ns.search(url)
    const exactMatches = matches.filter((node) => node.url === url)
    if (exactMatches.length > 0) {
      await Promise.all(exactMatches.map((node) => ns.remove(node.id)))
      return
    }
    await ns.create({
      parentId: ROOT_BOOKMARKS_BAR_ID,
      title: getBrowserTabChromeTitle(tab, url),
      url,
    })
  } catch (error) {
    console.error('[browser-shell] failed to toggle tab bookmark from hover card', error)
  }
}

export async function isTabBookmarked(
  host: HoverCardBookmarksHost | null,
  tab: HoverCardActionTab | null,
): Promise<boolean> {
  const ns = host?.bookmarks ?? null
  const url = tab?.url?.trim() ?? ''
  if (!ns || !tab || !url || !isBookmarkableUrl(url)) return false

  try {
    const matches = await ns.search(url)
    return matches.some((node) => node.url === url)
  } catch (error) {
    console.error('[browser-shell] failed to resolve hover card bookmark state', error)
    return false
  }
}

export function buildSplitWithTabMenuEntries(
  sourceTabId: number,
  tabs: readonly HoverCardActionTab[],
  getCachedFaviconDataUri: (favicon?: string) => string | null | undefined,
  excludedTabIds: ReadonlySet<number> | readonly number[] = [sourceTabId],
): SplitWithTabMenuEntry[] {
  const excluded = normalizeExcludedTabIds(excludedTabIds)
  return tabs
    .filter((tab) => !excluded.has(tab.tabId))
    .map((tab) => {
      const favicon = tab.favicons?.[0]
      return {
        tabId: tab.tabId,
        title: getBrowserTabChromeTitle(tab),
        url: tab.url || '',
        faviconDataUri: getCachedFaviconDataUri(favicon) ?? null,
        active: false,
      }
    })
}

export async function applySplitWithTabMenuResponse(
  response: Pick<SplitWithTabMenuShowResponse, 'action' | 'tabId'>,
  sourceTabId: number,
  handlers: {
    splitSourceWithExistingTab: (sourceTabId: number, selectedTabId: number) => Promise<void> | void
    splitSourceWithNewTab: (sourceTabId: number) => Promise<void> | void
  },
): Promise<void> {
  const action = response.action as SplitWithTabMenuAction
  if (action === 'select' && typeof response.tabId === 'number') {
    await handlers.splitSourceWithExistingTab(sourceTabId, response.tabId)
    return
  }
  if (action === 'new-tab') {
    await handlers.splitSourceWithNewTab(sourceTabId)
  }
}

export async function dispatchTabHoverCardAction<Event extends HoverCardActionEvent>(
  event: Event,
  dispatcher: HoverCardActionDispatcher<Event>,
): Promise<void> {
  if (isSplitHoverCardButtonId(event.buttonId)) {
    if (event.action === 'hover-enter') {
      dispatcher.scheduleSplitMenu(event)
      return
    }
    if (event.action === 'hover-leave') {
      dispatcher.clearSplitMenuTimer()
      return
    }
    dispatcher.clearSplitMenuTimer()
    dispatcher.hideOpenSplitMenu()
    await dispatcher.splitSourceWithActiveTab(event.tabId)
    return
  }

  if (event.action !== 'click') return

  const tab = dispatcher.getTabs().find((candidate) => candidate.tabId === event.tabId) ?? null
  if (event.buttonId === 'pin') {
    dispatcher.setTabPinned(event.tabId, tab?.pinned !== true)
    return
  }
  if (event.buttonId === 'bookmark') {
    await toggleBookmarkForTab(dispatcher.getWebContentsById(event.tabId), tab)
    return
  }
  if (event.buttonId === 'comment') {
    if (!canChatWithTab(tab)) return
    const browserViewContext = browserViewContextForTab(event.tabId, dispatcher.getTabSlots())
    await dispatcher.setActiveTab(event.tabId)
    dispatcher.openDocked(undefined, event.tabId, browserViewContext)
  }
}
