import type { BookmarkPopoverFolderEntry } from '@shared/bookmarks/contracts'

import { ROOT_BOOKMARKS_BAR_ID, ROOT_OTHER_BOOKMARKS_ID, ROOT_MOBILE_BOOKMARKS_ID } from '@shared/bookmarks/roots'
export { ROOT_BOOKMARKS_BAR_ID, ROOT_OTHER_BOOKMARKS_ID, ROOT_MOBILE_BOOKMARKS_ID } from '@shared/bookmarks/roots'

export type BookmarkNode = {
  id: string
  parentId?: string
  url?: string
  title: string
  children?: BookmarkNode[]
}

export type BookmarkBarBookmark = {
  type: 'bookmark'
  id: string
  title: string
  url: string
  faviconUrl?: string
}

export type BookmarkBarFolder = {
  type: 'folder'
  id: string
  title: string
  children: BookmarkBarItem[]
}

export type BookmarkBarItem = BookmarkBarBookmark | BookmarkBarFolder

function getBookmarkFaviconUrl(url: string): string | undefined {
  try {
    const parsedUrl = new URL(url)
    return `${parsedUrl.origin}/favicon.ico`
  } catch {
    return undefined
  }
}

export function getTopLevelBookmarkRoots(tree: BookmarkNode[]): BookmarkNode[] {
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

function buildBookmarkBarItem(node: BookmarkNode): BookmarkBarItem | null {
  const url = node.url?.trim()
  if (url) {
    return {
      type: 'bookmark',
      id: node.id,
      title: node.title?.trim() || url,
      url,
      faviconUrl: getBookmarkFaviconUrl(url),
    }
  }

  return {
    type: 'folder',
    id: node.id,
    title: node.title?.trim() || 'Untitled folder',
    children: (node.children ?? [])
      .map(buildBookmarkBarItem)
      .filter((item): item is BookmarkBarItem => item !== null),
  }
}

export function buildBookmarksBarItems(tree: BookmarkNode[]): BookmarkBarItem[] {
  const root = findBookmarksBarRoot(tree)
  if (!root) return []
  return (root.children ?? [])
    .map(buildBookmarkBarItem)
    .filter((item): item is BookmarkBarItem => item !== null)
}

function collectFolderDescendants(
  node: BookmarkNode,
  path: string[],
  output: BookmarkPopoverFolderEntry[],
): void {
  for (const child of node.children ?? []) {
    if (child.url?.trim() || child.id === ROOT_MOBILE_BOOKMARKS_ID) continue
    const title = child.title?.trim() || 'Untitled folder'
    const nextPath = [...path, title]
    output.push({ id: child.id, title: nextPath.join(' / ') })
    collectFolderDescendants(child, nextPath, output)
  }
}

export function collectBookmarkFolderEntries(tree: BookmarkNode[]): BookmarkPopoverFolderEntry[] {
  const roots = getTopLevelBookmarkRoots(tree)
  const entries: BookmarkPopoverFolderEntry[] = []

  for (const rootId of [ROOT_BOOKMARKS_BAR_ID, ROOT_OTHER_BOOKMARKS_ID]) {
    const root = roots.find((node) => node.id === rootId)
    if (!root) continue
    const rootTitle = rootId === ROOT_BOOKMARKS_BAR_ID ? 'Bookmarks Bar' : 'Other Bookmarks'
    entries.push({ id: root.id, title: rootTitle })
    collectFolderDescendants(root, [rootTitle], entries)
  }

  return entries
}
