import * as React from 'react'

import {
  buildBookmarksBarItems,
  type BookmarkBarItem,
  type BookmarkNode,
} from '@renderer/features/bookmarks/lib/bookmark-tree'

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

function buildBookmarksBarState(tree: BookmarkNode[]): BookmarksBarState {
  return { items: buildBookmarksBarItems(tree) }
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
