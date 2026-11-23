import type { ImportedBookmarkNode } from 'electron'

/** A folder already in the destination, as its saved bookmark file describes it. */
export type ExistingBookmarkFolder = {
  id: string
  title: string
  urls: Set<string>
  folders: ExistingBookmarkFolder[]
}
export type BookmarkMergePlan = {
  /** `parentId` is absent for the default destination, Other Bookmarks. */
  batches: Array<{ parentId?: string; nodes: ImportedBookmarkNode[] }>
  /** Links the destination already holds in the same folder. */
  alreadyPresent: number
}

function folder(value: unknown): ExistingBookmarkFolder | undefined {
  if (!value || typeof value !== 'object') return undefined
  const node = value as Record<string, unknown>
  if (typeof node.id !== 'string' || !/^\d+$/.test(node.id) || !Array.isArray(node.children)) return undefined
  const urls = new Set<string>()
  const folders: ExistingBookmarkFolder[] = []
  for (const child of node.children) {
    const nested = folder(child)
    if (nested) folders.push(nested)
    else if (child && typeof child === 'object' && typeof (child as { url?: unknown }).url === 'string') {
      urls.add((child as { url: string }).url)
    }
  }
  return { id: node.id, title: String(node.name ?? ''), urls, folders }
}

/** Imports land under Other Bookmarks. Anything unreadable means "unknown",
 * and the caller then imports exactly as it would into an empty profile. */
export function existingOtherBookmarks(text: string): ExistingBookmarkFolder | undefined {
  try {
    const file: unknown = JSON.parse(text)
    const roots = (file as { roots?: Record<string, unknown> } | null)?.roots
    return folder(roots?.other)
  } catch {
    return undefined
  }
}

/** A bookmark or folder as the live bookmark model describes it. */
export type LiveBookmark = { id: string; parent: string; title: string; url: string }

/** The saved file's numeric id for every bookmark and folder, by persistent
 * id, with Other Bookmarks itself under `other`. The file is written a few
 * seconds after a change, so it can lag behind the profile's bookmarks; it
 * is only trusted for these ids, which never change once assigned. */
export function savedBookmarkIds(text: string): Map<string, string> | undefined {
  try {
    const roots = (JSON.parse(text) as { roots?: Record<string, unknown> } | null)?.roots
    if (!roots || typeof roots !== 'object') return undefined
    const ids = new Map<string, string>()
    const visit = (value: unknown, root: string | undefined) => {
      if (!value || typeof value !== 'object') return
      const node = value as { id?: unknown; guid?: unknown; children?: unknown }
      const id = typeof node.id === 'string' && /^\d+$/.test(node.id) ? node.id : undefined
      if (root === 'other' && id) ids.set('other', id)
      else if (!root && typeof node.guid === 'string' && id) ids.set(node.guid.toLowerCase(), id)
      if (Array.isArray(node.children)) for (const child of node.children) visit(child, undefined)
    }
    for (const [name, root] of Object.entries(roots)) visit(root, name)
    return ids
  } catch {
    return undefined
  }
}

/** Other Bookmarks as it is right now. Names, links and where each one sits
 * come from the live model, so a folder renamed or a link moved a moment ago
 * is planned against as it is, not as the saved file last recorded it. The
 * file supplies only the numeric id the engine needs to add into a folder.
 * Undefined when the file does not know one of the folders yet. */
export function liveOtherBookmarks(
  live: readonly LiveBookmark[],
  ids: ReadonlyMap<string, string>,
): ExistingBookmarkFolder | undefined {
  const children = new Map<string, LiveBookmark[]>()
  for (const node of live) children.set(node.parent, [...(children.get(node.parent) ?? []), node])
  let complete = true
  const build = (key: string, title: string, seen: ReadonlySet<string>): ExistingBookmarkFolder => {
    const id = ids.get(key)
    if (!id) complete = false
    const result: ExistingBookmarkFolder = { id: id ?? '', title, urls: new Set(), folders: [] }
    for (const child of children.get(key) ?? []) {
      if (child.url) result.urls.add(child.url)
      else if (!seen.has(child.id)) result.folders.push(build(child.id.toLowerCase(), child.title, new Set(seen).add(child.id)))
    }
    return result
  }
  const other = build('other', '', new Set())
  return complete ? other : undefined
}

/** Bringing the same browser in again adds what is new and leaves the rest:
 * a link already in the matching folder is not added twice, and a folder that
 * already exists receives only its new children instead of gaining a twin.
 * Folders match by name under the same parent; nothing is moved or renamed. */
export function planBookmarkMerge(
  entries: readonly ImportedBookmarkNode[],
  destination: ExistingBookmarkFolder | undefined,
): BookmarkMergePlan {
  if (!destination) return { batches: entries.length ? [{ nodes: [...entries] }] : [], alreadyPresent: 0 }
  const plan: BookmarkMergePlan = { batches: [], alreadyPresent: 0 }
  const visit = (nodes: readonly ImportedBookmarkNode[], parent: ExistingBookmarkFolder, root: boolean) => {
    const fresh: ImportedBookmarkNode[] = []
    for (const node of nodes) {
      if (typeof node.url === 'string') {
        if (parent.urls.has(node.url)) plan.alreadyPresent++
        else fresh.push(node)
        continue
      }
      const match = parent.folders.find((existing) => existing.title === node.title)
      if (match) visit(node.children ?? [], match, false)
      else fresh.push(node)
    }
    if (fresh.length) plan.batches.push({ ...(root ? {} : { parentId: parent.id }), nodes: fresh })
  }
  visit(entries, destination, true)
  return plan
}
