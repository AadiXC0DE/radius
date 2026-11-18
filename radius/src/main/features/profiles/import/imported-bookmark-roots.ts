import { ROOT_BOOKMARKS_BAR_ID, ROOT_OTHER_BOOKMARKS_ID, ROOT_MOBILE_BOOKMARKS_ID } from '@shared/bookmarks/roots'

/** System roots are destinations, not ordinary folders named "Toolbar". User
 * folders and unsupported special roots remain whole under Other Bookmarks. */
export function importedBookmarkBatches<T extends { type: string; role?: string; children?: T[] }>(nodes: readonly T[]): Array<{ parentId: string; nodes: T[] }> {
  const batches = new Map<string, T[]>()
  const add = (parentId: string, children: T[]): void => {
    if (children.length) batches.set(parentId, [...(batches.get(parentId) ?? []), ...children])
  }
  const visit = (node: T): void => {
    if (node.type === 'folder' && node.role === 'root') { node.children?.forEach(visit); return }
    const parentId = node.role === 'toolbar' ? ROOT_BOOKMARKS_BAR_ID
      : node.role === 'other' ? ROOT_OTHER_BOOKMARKS_ID : node.role === 'mobile' ? ROOT_MOBILE_BOOKMARKS_ID : undefined
    if (node.type === 'folder' && parentId) add(parentId, node.children ?? [])
    else add(ROOT_OTHER_BOOKMARKS_ID, [node])
  }
  nodes.forEach(visit)
  return [...batches].map(([parentId, nodes]) => ({ parentId, nodes }))
}
