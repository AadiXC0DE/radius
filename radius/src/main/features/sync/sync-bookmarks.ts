import type { SyncAdapter } from './sync-engine'
import type { SyncValues } from './sync-model'

export type SyncBookmark = { id: string; parent: string; index: number; title: string; url: string }
export type SyncBookmarkSession = {
  syncBookmarks(options?: { expected: SyncBookmark[]; nodes: SyncBookmark[] }): Promise<SyncBookmark[]>
}
export function requireSyncBookmarkSession(value: unknown): SyncBookmarkSession {
  if (!value || typeof value !== 'object' || !('syncBookmarks' in value) || typeof value.syncBookmarks !== 'function') throw new Error('This Electron build does not yet support bookmark sync')
  return value as SyncBookmarkSession
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const roots = new Set(['bar', 'other', 'mobile'])
export function portableSyncUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 16_384) return false
  try {
    const url = new URL(value)
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password
  } catch { return false }
}
function portable(node: SyncBookmark): boolean { return !node.url || portableSyncUrl(node.url) }

export function createBookmarkSyncAdapter(session: SyncBookmarkSession): SyncAdapter {
  let observed: SyncBookmark[] = []
  return {
    async capture() {
      observed = await session.syncBookmarks()
      const result: SyncValues = {}
      for (const node of observed) {
        // Exclusion is reversible; only removal from the native model is a
        // permanent deletion. Never include an excluded title or URL.
        result[`${node.id}/excluded`] = !portable(node)
        if (!portable(node)) continue
        result[`${node.id}/title`] = node.title
        result[`${node.id}/url`] = node.url
        result[`${node.id}/parent`] = node.parent
        result[`${node.id}/index`] = node.index
      }
      return result
    },
    async apply(values) {
      const nodes = new Map(observed.map(node => [node.id, { ...node }]))
      const ids = new Set(Object.keys(values).map(key => key.split('/')[0]).filter(id => uuid.test(id)))
      for (const id of ids) {
        // A formerly shared bookmark may now point to a local file or another
        // excluded URL. Its remote tombstone must not remove that local copy.
        const local = nodes.get(id)
        if (local && !portable(local)) continue
        if (values[`${id}/deleted`] === true || values[`${id}/excluded`] === true) { nodes.delete(id); continue }
        const title = values[`${id}/title`], url = values[`${id}/url`], parent = values[`${id}/parent`], index = values[`${id}/index`]
        if (typeof title !== 'string' || title.length > 8192 || typeof url !== 'string' || (url && !portableSyncUrl(url))
          || typeof parent !== 'string' || (!roots.has(parent) && !uuid.test(parent)) || typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0) continue
        nodes.set(id, { id, title, url, parent, index })
      }
      // Missing/deleted parents and concurrent move cycles have a deterministic
      // recovery location. No descendant is discarded merely with its folder.
      for (const node of [...nodes.values()].sort((a, b) => a.id.localeCompare(b.id))) {
        const seen = new Set([node.id])
        let parent = node.parent
        while (!roots.has(parent)) {
          const ancestor = nodes.get(parent)
          if (!ancestor || ancestor.url || seen.has(parent)) { node.parent = 'other'; break }
          seen.add(parent)
          parent = ancestor.parent
        }
      }
      const desired = [...nodes.values()]
      const canonical = (items: SyncBookmark[]) => JSON.stringify([...items].sort((a, b) => a.id.localeCompare(b.id)))
      if (canonical(desired) !== canonical(observed)) observed = await session.syncBookmarks({ expected: observed, nodes: desired })
    },
  }
}
