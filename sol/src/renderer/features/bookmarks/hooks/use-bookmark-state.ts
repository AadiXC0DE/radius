import * as React from 'react'

import {
  type BookmarkPopoverFolderEntry,
  type BookmarkPopoverShowResponse,
} from '@shared/bookmarks/contracts'
import { isBookmarkableUrl } from '@renderer/features/bookmarks/lib/url'

// Permanent bookmark-node ids preserved at the cv.bookmarks Mojo
// boundary (see CONTENTVIEW-CAPABILITY-MATRIX.md). We rely on these
// being stable so we don't have to walk the whole tree every time we
// need a default parent folder.
const ROOT_BOOKMARKS_BAR_ID = '1'
const ROOT_OTHER_BOOKMARKS_ID = '2'
const ROOT_MOBILE_BOOKMARKS_ID = '3'

// Local mirror of the BookmarkNode shape from
// src/electron/lib/renderer/content-view/content-view-bookmarks.ts. The
// ambient ContentViewElement type references ContentViewBookmarkNode but
// the d.ts never defines it, so we describe the bits we touch here.
type BookmarkNode = {
  id: string
  parentId?: string
  url?: string
  title: string
  children?: BookmarkNode[]
}

// Lightweight mirror of the BookmarksNamespace surface we actually use.
// Cast at the access site since the ambient declaration lacks fields.
type BookmarksNamespaceLike = {
  search: (query: string) => Promise<BookmarkNode[]>
  getTree: () => Promise<BookmarkNode[]>
  create: (details: { parentId?: string; title: string; url?: string }) => Promise<BookmarkNode>
  update: (id: string, changes: { title?: string; url?: string }) => Promise<BookmarkNode>
  move: (
    id: string,
    destinationOrParentId: { parentId: string; index?: number } | string,
    index?: number,
  ) => Promise<BookmarkNode>
  remove: (id: string) => Promise<void>
  addEventListener?: (type: string, listener: (event: Event) => void) => void
  removeEventListener?: (type: string, listener: (event: Event) => void) => void
  startListening?: () => void
  stopListening?: () => void
}

type BookmarksHost = {
  addEventListener?: (type: string, listener: (event: Event) => void) => void
  removeEventListener?: (type: string, listener: (event: Event) => void) => void
  bookmarks?: BookmarksNamespaceLike
}

function getBookmarksNamespace(cv: BookmarksHost | null): BookmarksNamespaceLike | null {
  if (!cv) return null
  return cv.bookmarks ?? null
}

export type BookmarkOpenAnchorRect = {
  x: number
  y: number
  width: number
  height: number
}

export interface UseBookmarkStateResult {
  /** True when the current URL accepts a bookmark icon at all. */
  bookmarkable: boolean
  /** True when the current URL already has a bookmark in the model. */
  isBookmarked: boolean
  /**
   * Open the native popover anchored to the given rect. Adds a
   * bookmark on the fly if one doesn't already exist (Chrome/Dia
   * behavior), then resolves the user's edits through cv.bookmarks.
   */
  openPopover: (anchorRect: BookmarkOpenAnchorRect) => Promise<void>
}

export function useBookmarkState(
  cv: BookmarksHost | null,
  currentUrl: string,
  currentTitle: string,
): UseBookmarkStateResult {
  const bookmarkable = React.useMemo(
    () => isBookmarkableUrl(currentUrl),
    [currentUrl],
  )

  const [bookmarkId, setBookmarkId] = React.useState<string | null>(null)

  // Refs that the openPopover async path reads. Async callers can fire
  // long after their dependent props move; we want the latest snapshot
  // at apply-time, not whatever was captured when the user clicked.
  const cvRef = React.useRef(cv)
  cvRef.current = cv
  const urlRef = React.useRef(currentUrl)
  urlRef.current = currentUrl
  const titleRef = React.useRef(currentTitle)
  titleRef.current = currentTitle
  const bookmarkIdRef = React.useRef<string | null>(bookmarkId)
  bookmarkIdRef.current = bookmarkId

  // Re-derive `bookmarkId` whenever the URL changes or the bookmark
  // model fires a relevant mutation event. The lookup goes through
  // `search(url)` (which matches title and URL substrings), then we
  // filter to entries whose url is an exact match.
  const refreshBookmarkId = React.useCallback(async () => {
    const ns = getBookmarksNamespace(cvRef.current)
    const url = urlRef.current.trim()
    if (!ns || !url || !isBookmarkableUrl(url)) {
      setBookmarkId(null)
      return
    }
    try {
      const matches = await ns.search(url)
      const exact = matches.find((node) => typeof node.url === 'string' && node.url === url)
      setBookmarkId(exact?.id ?? null)
    } catch (error) {
      console.warn('[browser-shell] cv.bookmarks.search failed', error)
      setBookmarkId(null)
    }
  }, [])

  React.useEffect(() => {
    void refreshBookmarkId()
  }, [cv, currentUrl, refreshBookmarkId])

  // Subscribe to created / removed / changed / moved so the icon stays
  // in sync when state mutates from another surface (manage page, sync,
  // etc.). The handler is purposefully cheap — just re-runs the lookup.
  React.useEffect(() => {
    const ns = getBookmarksNamespace(cv)
    if (!ns) return
    const handler = () => {
      void refreshBookmarkId()
    }
    const cleanups: Array<() => void> = []
    if (typeof ns.addEventListener === 'function' && typeof ns.removeEventListener === 'function') {
      ns.addEventListener('created', handler)
      ns.addEventListener('removed', handler)
      ns.addEventListener('changed', handler)
      ns.addEventListener('moved', handler)
      cleanups.push(() => {
        ns.removeEventListener?.('created', handler)
        ns.removeEventListener?.('removed', handler)
        ns.removeEventListener?.('changed', handler)
        ns.removeEventListener?.('moved', handler)
      })
    } else if (
      typeof cv?.addEventListener === 'function' &&
      typeof cv.removeEventListener === 'function'
    ) {
      ns.startListening?.()
      const eventNames = [
        'bookmark-created',
        'bookmark-removed',
        'bookmark-changed',
        'bookmark-moved',
      ]
      for (const eventName of eventNames) {
        cv.addEventListener(eventName, handler)
      }
      cleanups.push(() => {
        for (const eventName of eventNames) {
          cv.removeEventListener?.(eventName, handler)
        }
        ns.stopListening?.()
      })
    }
    return () => {
      for (const cleanup of cleanups) cleanup()
    }
  }, [cv, refreshBookmarkId])

  const openPopover = React.useCallback(
    async (anchorRect: BookmarkOpenAnchorRect) => {
      const ns = getBookmarksNamespace(cvRef.current)
      const url = urlRef.current.trim()
      const titleAtClick = titleRef.current.trim() || url
      if (!ns || !url || !isBookmarkableUrl(url)) return

      // Resolve a stable bookmark id. If the page isn't bookmarked yet,
      // create one in the Bookmarks Bar first (Chrome/Dia behavior:
      // the icon click both adds and opens the editor).
      let activeBookmarkId = bookmarkIdRef.current
      let isNewlyAdded = false
      let initialFolderId = ROOT_BOOKMARKS_BAR_ID
      let initialName = titleAtClick

      if (!activeBookmarkId) {
        try {
          const created = await ns.create({
            parentId: ROOT_BOOKMARKS_BAR_ID,
            title: titleAtClick,
            url,
          })
          activeBookmarkId = created.id
          initialFolderId = created.parentId ?? ROOT_BOOKMARKS_BAR_ID
          initialName = created.title || titleAtClick
          isNewlyAdded = true
          setBookmarkId(activeBookmarkId)
        } catch (error) {
          console.error('[browser-shell] cv.bookmarks.create failed', error)
          return
        }
      } else {
        // For the edit flow, re-fetch the latest title + parent so the
        // popover doesn't show stale form values when another surface
        // updated the bookmark while the icon was idle.
        try {
          const matches = await ns.search(url)
          const node = matches.find((n) => n.id === activeBookmarkId)
          if (node) {
            initialFolderId = node.parentId ?? ROOT_BOOKMARKS_BAR_ID
            initialName = node.title || titleAtClick
          }
        } catch {
          // Best-effort; fall back to the click-time defaults.
        }
      }

      const folders = await collectFolderEntries(ns)
      const promptId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `bookmark-${Date.now()}-${Math.random()}`

      let result: BookmarkPopoverShowResponse
      try {
        result = await window.browserShell.showBookmarkPopover({
          promptId,
          anchorRect,
          title: isNewlyAdded ? 'Bookmark added' : 'Edit bookmark',
          name: initialName,
          folders,
          currentFolderId: initialFolderId,
        })
      } catch (error) {
        console.error('[browser-shell] showBookmarkPopover failed', error)
        return
      }

      await applyBookmarkIntent(ns, activeBookmarkId, initialName, initialFolderId, result)

      // The popover may have removed the bookmark or moved it; refresh
      // so the icon's filled/unfilled state matches reality immediately.
      void refreshBookmarkId()
    },
    [refreshBookmarkId],
  )

  const isBookmarked = bookmarkable && bookmarkId !== null

  return React.useMemo(
    () => ({
      bookmarkable,
      isBookmarked,
      openPopover,
    }),
    [bookmarkable, isBookmarked, openPopover],
  )
}

async function collectFolderEntries(
  ns: BookmarksNamespaceLike,
): Promise<BookmarkPopoverFolderEntry[]> {
  // Flat list per the v1 plan: roots "1" Bookmarks Bar + "2" Other
  // Bookmarks, plus their direct folder children. Mobile ("3") and URL
  // nodes everywhere are skipped.
  const entries: BookmarkPopoverFolderEntry[] = []
  let tree: BookmarkNode[]
  try {
    tree = await ns.getTree()
  } catch (error) {
    console.warn('[browser-shell] cv.bookmarks.getTree failed', error)
    return entries
  }

  // The tree may be rooted at "0" with [bar, other, mobile] as children,
  // OR returned as the root array `[bar, other, mobile]` directly. Walk
  // both shapes.
  const tops: BookmarkNode[] = []
  for (const node of tree) {
    if (node.id === '0' && Array.isArray(node.children)) {
      tops.push(...node.children)
    } else {
      tops.push(node)
    }
  }

  const orderedRootIds = [ROOT_BOOKMARKS_BAR_ID, ROOT_OTHER_BOOKMARKS_ID]
  for (const rootId of orderedRootIds) {
    const root = tops.find((node) => node.id === rootId)
    if (!root) continue
    entries.push({
      id: root.id,
      title: rootId === ROOT_BOOKMARKS_BAR_ID ? 'Bookmarks Bar' : 'Other Bookmarks',
    })
    for (const child of root.children ?? []) {
      if (typeof child.url === 'string' && child.url.length > 0) continue
      if (child.id === ROOT_MOBILE_BOOKMARKS_ID) continue
      entries.push({ id: child.id, title: child.title || 'Untitled folder' })
    }
  }

  return entries
}

async function moveBookmark(
  ns: BookmarksNamespaceLike,
  bookmarkId: string,
  destination: { parentId: string; index?: number },
): Promise<BookmarkNode> {
  if (ns.move.length >= 3) {
    return ns.move(bookmarkId, destination.parentId, destination.index)
  }
  return ns.move(bookmarkId, destination)
}

async function applyBookmarkIntent(
  ns: BookmarksNamespaceLike,
  bookmarkId: string,
  initialName: string,
  initialFolderId: string,
  result: BookmarkPopoverShowResponse,
): Promise<void> {
  if (result.action === 'cancel') {
    // Esc — leave name + folder untouched. The bookmark itself remains
    // (matches Chrome behavior: the icon click already created it).
    return
  }

  if (result.action === 'remove') {
    try {
      await ns.remove(bookmarkId)
    } catch (error) {
      console.error('[browser-shell] cv.bookmarks.remove failed', error)
    }
    return
  }

  // Both 'done' and 'dismiss' commit edits.
  const finalName = (result.name ?? '').trim()
  if (finalName.length > 0 && finalName !== initialName) {
    try {
      await ns.update(bookmarkId, { title: finalName })
    } catch (error) {
      console.error('[browser-shell] cv.bookmarks.update failed', error)
    }
  }

  let targetFolderId: string | null = result.folderId
  const newFolderName = (result.newFolderName ?? '').trim()
  if (newFolderName.length > 0) {
    try {
      const created = await ns.create({
        parentId: ROOT_BOOKMARKS_BAR_ID,
        title: newFolderName,
      })
      targetFolderId = created.id
    } catch (error) {
      console.error('[browser-shell] cv.bookmarks.create (new folder) failed', error)
      targetFolderId = null
    }
  }

  if (targetFolderId && targetFolderId !== initialFolderId) {
    try {
      await moveBookmark(ns, bookmarkId, { parentId: targetFolderId })
    } catch (error) {
      console.error('[browser-shell] cv.bookmarks.move failed', error)
    }
  }
}
