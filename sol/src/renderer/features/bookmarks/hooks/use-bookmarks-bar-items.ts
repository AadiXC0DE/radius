import * as React from 'react'

import type { BookmarkBarItem } from '@renderer/features/bookmarks/components/bookmarks-bar'

const ROOT_BOOKMARKS_BAR_ID = '1'

type BookmarkNode = {
  id: string
  parentId?: string
  url?: string
  title: string
  children?: BookmarkNode[]
}

type BookmarksNamespaceLike = {
  getTree: () => Promise<BookmarkNode[]>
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

export type BookmarksBarState = {
  items: BookmarkBarItem[]
}

function getBookmarksNamespace(host: BookmarksHost | null): BookmarksNamespaceLike | null {
  return host?.bookmarks ?? null
}

function getBookmarkFaviconUrl(url: string): string | undefined {
  try {
    const parsedUrl = new URL(url)
    return `${parsedUrl.origin}/favicon.ico`
  } catch {
    return undefined
  }
}

function getTopLevelBookmarkRoots(tree: BookmarkNode[]): BookmarkNode[] {
  const roots: BookmarkNode[] = []
  for (const node of tree) {
    if (node.id === '0' && Array.isArray(node.children)) {
      roots.push(...node.children)
    } else {
      roots.push(node)
    }
  }
  return roots
}

function findBookmarksBarRoot(tree: BookmarkNode[]): BookmarkNode | null {
  const roots = getTopLevelBookmarkRoots(tree)
  return (
    roots.find((node) => node.id === ROOT_BOOKMARKS_BAR_ID) ??
    roots.find((node) => /bookmark/i.test(node.title || '')) ??
    null
  )
}

function collectBookmarkItems(
  node: BookmarkNode,
  folderPath: string[],
  output: BookmarkBarItem[],
): void {
  if (typeof node.url === 'string' && node.url.trim()) {
    const url = node.url.trim()
    output.push({
      id: node.id,
      title: node.title?.trim() || url,
      url,
      faviconUrl: getBookmarkFaviconUrl(url),
      folderTitle: folderPath.at(-1),
    })
    return
  }

  const nextFolderPath = node.title?.trim() ? [...folderPath, node.title.trim()] : folderPath
  for (const child of node.children ?? []) {
    collectBookmarkItems(child, nextFolderPath, output)
  }
}

function buildBookmarksBarState(tree: BookmarkNode[]): BookmarksBarState {
  const root = findBookmarksBarRoot(tree)
  if (!root) {
    return { items: [] }
  }

  const items: BookmarkBarItem[] = []
  for (const child of root.children ?? []) {
    collectBookmarkItems(child, [root.title || 'Bookmarks Bar'], items)
  }

  return { items }
}

export function useBookmarksBarItems(host: BookmarksHost | null): BookmarksBarState {
  const [state, setState] = React.useState<BookmarksBarState>({
    items: [],
  })

  const refresh = React.useCallback(async () => {
    const ns = getBookmarksNamespace(host)
    if (!ns) {
      setState({ items: [] })
      return
    }

    try {
      const tree = await ns.getTree()
      setState(buildBookmarksBarState(tree))
    } catch (error) {
      console.warn('[browser-shell] cv.bookmarks.getTree failed', error)
      setState({ items: [] })
    }
  }, [host])

  React.useEffect(() => {
    void refresh()
  }, [refresh])

  React.useEffect(() => {
    const ns = getBookmarksNamespace(host)
    if (!ns) return

    const handler = () => {
      void refresh()
    }

    if (typeof ns.addEventListener === 'function' && typeof ns.removeEventListener === 'function') {
      ns.addEventListener('created', handler)
      ns.addEventListener('removed', handler)
      ns.addEventListener('changed', handler)
      ns.addEventListener('moved', handler)
      return () => {
        ns.removeEventListener?.('created', handler)
        ns.removeEventListener?.('removed', handler)
        ns.removeEventListener?.('changed', handler)
        ns.removeEventListener?.('moved', handler)
      }
    }

    if (typeof host?.addEventListener !== 'function' || typeof host.removeEventListener !== 'function') {
      return
    }

    ns.startListening?.()
    const eventNames = [
      'bookmark-created',
      'bookmark-removed',
      'bookmark-changed',
      'bookmark-moved',
    ]
    for (const eventName of eventNames) {
      host.addEventListener(eventName, handler)
    }

    return () => {
      for (const eventName of eventNames) {
        host.removeEventListener?.(eventName, handler)
      }
      ns.stopListening?.()
    }
  }, [host, refresh])

  return state
}
