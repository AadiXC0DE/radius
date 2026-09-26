import type {
  SplitWithTabMenuAction,
  SplitWithTabMenuCommand,
  SplitWithTabMenuShowResponse,
} from '../../../../shared/split-with-tab/contracts.ts'
import type { TabHoverCardButtonAction } from '../../../../shared/tab-hover-card/contracts.ts'
import type { BrowserShellBrowserViewContext } from '../../../../shared/chat/contracts.ts'
import type { TabContextMenuBookmarkFolderOption } from '../../../../shared/tabs/tab-context-menu.ts'
import { isBookmarkableUrl } from '../../bookmarks/lib/url.ts'
import {
  getBrowserTabChromeTitle,
  type BrowserTabChromeTitleLike,
} from './browser-tab-title.ts'

export const ROOT_BOOKMARKS_BAR_ID = '1'
export const ROOT_OTHER_BOOKMARKS_ID = '2'
export const ROOT_MOBILE_BOOKMARKS_ID = '3'
export const SPLIT_MENU_HOVER_DELAY_MS = 650
export const HOVER_CARD_SPLIT_BUTTON_ID = 'split'
export const LEGACY_HOVER_CARD_SPLIT_BUTTON_ID = 'book'

export type HoverCardBookmarkNode = {
  id: string
  parentId?: string
  title?: string
  url?: string
  children?: HoverCardBookmarkNode[]
}

export type HoverCardBookmarksNamespace = {
  search: (query: string) => Promise<HoverCardBookmarkNode[]>
  getTree?: () => Promise<HoverCardBookmarkNode[]>
  create: (details: {
    parentId?: string
    title: string
    url?: string
  }) => Promise<HoverCardBookmarkNode>
  update?: (id: string, changes: { title?: string; url?: string }) => Promise<HoverCardBookmarkNode>
  remove: (id: string) => Promise<void>
  move?: (
    id: string,
    destinationOrParentId: { parentId: string } | string,
  ) => Promise<HoverCardBookmarkNode>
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

export function buildSplitWithTabMenuCommands(
  sourceTabId: number | null,
  visibleTabIds: readonly number[] | undefined,
): SplitWithTabMenuCommand[] {
  const splitTabIds = visibleTabIds && sourceTabId !== null && visibleTabIds.includes(sourceTabId)
    ? visibleTabIds
    : sourceTabId === null
      ? []
      : [sourceTabId]
  const sourceIndex = sourceTabId === null ? -1 : splitTabIds.indexOf(sourceTabId)
  const sourceIsSplit = splitTabIds.length > 1 && sourceIndex >= 0

  return [
    ...(sourceIsSplit
      ? [
          { action: 'move-tab-left', label: 'Move Left', enabled: sourceIndex > 0 } as const,
          {
            action: 'move-tab-right',
            label: 'Move Right',
            enabled: sourceIndex < splitTabIds.length - 1,
          } as const,
        ]
      : []),
    { action: 'new-tab', label: 'New Tab', separatorBefore: sourceIsSplit },
    { action: 'add-right-split', label: 'Add Right Split', separatorBefore: true },
    { action: 'add-left-split', label: 'Add Left Split' },
    ...(sourceIsSplit
      ? [{
          action: 'separate-tab-from-split',
          label: 'Separate Tab from Split',
          separatorBefore: true,
        } as const]
      : []),
  ]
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

export async function listBookmarkFoldersForTab(
  host: HoverCardBookmarksHost | null,
): Promise<TabContextMenuBookmarkFolderOption[]> {
  const ns = host?.bookmarks ?? null
  const fallbackFolders = [
    { id: ROOT_BOOKMARKS_BAR_ID, name: 'Bookmarks Bar' },
    { id: ROOT_OTHER_BOOKMARKS_ID, name: 'Other Bookmarks' },
  ]
  if (!ns?.getTree) return fallbackFolders

  try {
    const tree = await ns.getTree()
    const roots = tree.flatMap((node) => (
      node.id === '0' && Array.isArray(node.children) ? node.children : [node]
    ))
    const rootById = new Map(roots.map((node) => [node.id, node]))
    const folders: TabContextMenuBookmarkFolderOption[] = []
    const appendDescendantFolders = (
      node: HoverCardBookmarkNode,
      path: string[],
    ) => {
      for (const child of node.children ?? []) {
        if (child.url || child.id === ROOT_MOBILE_BOOKMARKS_ID) continue
        const title = child.title?.trim() || 'Untitled Folder'
        const nextPath = [...path, title]
        folders.push({ id: child.id, name: nextPath.join(' / ') })
        appendDescendantFolders(child, nextPath)
      }
    }
    for (const rootId of [ROOT_BOOKMARKS_BAR_ID, ROOT_OTHER_BOOKMARKS_ID]) {
      const root = rootById.get(rootId)
      if (!root) continue
      const rootName = rootId === ROOT_BOOKMARKS_BAR_ID ? 'Bookmarks Bar' : 'Other Bookmarks'
      folders.push({ id: root.id, name: rootName })
      appendDescendantFolders(root, [rootName])
    }
    return folders.length > 0 ? folders : fallbackFolders
  } catch (error) {
    console.warn('[browser-shell] failed to list bookmark folders for tab context menu', error)
    return fallbackFolders
  }
}

export async function addBookmarkToFolder(
  host: HoverCardBookmarksHost | null,
  tab: HoverCardActionTab | null,
  folderId = ROOT_BOOKMARKS_BAR_ID,
): Promise<void> {
  const ns = host?.bookmarks ?? null
  const url = tab?.url?.trim() ?? ''
  if (!ns || !tab || !url || !isBookmarkableUrl(url)) return

  try {
    const matches = await ns.search(url)
    const existing = matches.find((node) => node.url === url)
    if (!existing) {
      await ns.create({
        parentId: folderId,
        title: getBrowserTabChromeTitle(tab, url),
        url,
      })
      return
    }
    if (existing.parentId === folderId || !ns.move) return
    if (ns.move.length >= 2) {
      await ns.move(existing.id, { parentId: folderId })
    }
  } catch (error) {
    console.error('[browser-shell] failed to add bookmark from tab context menu', error)
  }
}

export async function openBookmarkEditorForTab(
  host: HoverCardBookmarksHost | null,
  tab: HoverCardActionTab | null,
  anchorRect: { x: number; y: number; width: number; height: number },
): Promise<void> {
  const ns = host?.bookmarks ?? null
  const url = tab?.url?.trim() ?? ''
  if (!ns || !tab || !url || !isBookmarkableUrl(url)) return

  try {
    const matches = await ns.search(url)
    let bookmark = matches.find((node) => node.url === url) ?? null
    const isNewBookmark = bookmark === null
    if (!bookmark) {
      bookmark = await ns.create({
        parentId: ROOT_BOOKMARKS_BAR_ID,
        title: getBrowserTabChromeTitle(tab, url),
        url,
      })
    }

    const initialTitle = bookmark.title?.trim() || getBrowserTabChromeTitle(tab, url)
    const initialFolderId = bookmark.parentId ?? ROOT_BOOKMARKS_BAR_ID
    const folders = await listBookmarkFoldersForTab(host)
    const promptId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `tab-bookmark:${Date.now()}:${Math.random().toString(36).slice(2)}`
    const result = await window.browserShell.showBookmarkPopover({
      promptId,
      anchorRect,
      title: isNewBookmark ? 'Bookmark added' : 'Edit bookmark',
      name: initialTitle,
      folders: folders.map((folder) => ({
        id: folder.id,
        title: folder.name?.trim() || 'Untitled Folder',
      })),
      currentFolderId: initialFolderId,
    })

    if (result.action === 'cancel') return
    if (result.action === 'remove') {
      await ns.remove(bookmark.id)
      return
    }

    const finalTitle = result.name.trim()
    if (finalTitle && finalTitle !== initialTitle && ns.update) {
      await ns.update(bookmark.id, { title: finalTitle })
    }
    let targetFolderId = result.folderId
    const newFolderName = result.newFolderName?.trim()
    if (newFolderName) {
      const folder = await ns.create({
        parentId: ROOT_BOOKMARKS_BAR_ID,
        title: newFolderName,
      })
      targetFolderId = folder.id
    }
    if (targetFolderId && targetFolderId !== initialFolderId && ns.move) {
      await ns.move(bookmark.id, { parentId: targetFolderId })
    }
  } catch (error) {
    console.error('[browser-shell] failed to edit bookmark from tab context menu', error)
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
    addSplit?: (sourceTabId: number, direction: 'left' | 'right') => Promise<void> | void
    moveSplit?: (sourceTabId: number, direction: 'left' | 'right') => Promise<void> | void
    separateSplit?: (sourceTabId: number) => Promise<void> | void
  },
): Promise<void> {
  const action = response.action as SplitWithTabMenuAction
  if (action === 'select' && typeof response.tabId === 'number') {
    await handlers.splitSourceWithExistingTab(sourceTabId, response.tabId)
    return
  }
  if (action === 'new-tab') {
    await handlers.splitSourceWithNewTab(sourceTabId)
    return
  }
  if (action === 'add-left-split' || action === 'add-right-split') {
    await handlers.addSplit?.(
      sourceTabId,
      action === 'add-left-split' ? 'left' : 'right',
    )
    return
  }
  if (action === 'move-tab-left' || action === 'move-tab-right') {
    await handlers.moveSplit?.(
      sourceTabId,
      action === 'move-tab-left' ? 'left' : 'right',
    )
    return
  }
  if (action === 'separate-tab-from-split') {
    await handlers.separateSplit?.(sourceTabId)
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
