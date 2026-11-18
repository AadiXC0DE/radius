// Ardia ImportWriter acknowledgement semantics (Apache-2.0), Copyright 2026 Mantra Patel.
// Reference 7680d16979b3df05ea568933516e5fe4bfdcd540. Radius implementation uses
// only public native-session writer APIs and never estimates successful write counts.
import type { SafariBookmarkNode, SafariHistoryEntry } from './safari-import-model'
import { importedBookmarkBatches } from './imported-bookmark-roots'

export type SafariNativeImportReply = {
  success?: boolean
  imported?: string[]
  counts?: Record<string, number>
  skipped?: Array<{ surface?: string; reason?: string; count?: number }>
  warnings?: string[]
}
export type SafariNativeStoreWriter = {
  importBookmarks?: (nodes: SafariBookmarkNode[], options: { parentId: string }) => Promise<SafariNativeImportReply>
  importHistory?: (entries: SafariHistoryEntry[]) => Promise<SafariNativeImportReply>
  flushProfileStores?: () => Promise<void>
  _flushHistoryForTesting?: () => Promise<void>
  flushStorageData?: () => void
}

/** Fork-only session methods are optional; validate the capability boundary at runtime. */
export function isSafariNativeStoreWriter(value: unknown): value is SafariNativeStoreWriter {
  if (value === null || typeof value !== 'object') return false
  for (const key of ['importBookmarks', 'importHistory', 'flushProfileStores', '_flushHistoryForTesting', 'flushStorageData'] as const) {
    const method: unknown = Reflect.get(value, key)
    if (method !== undefined && typeof method !== 'function') return false
  }
  return true
}
export type SafariStoreWriteResult = {
  imported: Array<'bookmarks' | 'history'>
  counts: Partial<Record<'bookmarks' | 'history', number>>
  warnings: string[]
}

export function countSafariBookmarkLinks(nodes: readonly SafariBookmarkNode[]): number {
  return nodes.reduce((n, node) => n + (node.type === 'bookmark' ? 1 : countSafariBookmarkLinks(node.children)), 0)
}

function acknowledgedCount(reply: SafariNativeImportReply | undefined, kind: 'bookmarks' | 'history', requested: number, warnings: string[]): number {
  warnings.push(...(Array.isArray(reply?.warnings) ? reply.warnings.filter(v => typeof v === 'string') : []))
  // bookmarkUrls is preferred: some native builds count folders in `bookmarks`.
  const count = kind === 'bookmarks' ? reply?.counts?.bookmarkUrls ?? reply?.counts?.bookmarks : reply?.counts?.history
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0 || count > requested) {
    warnings.push(`Safari ${kind} writer did not acknowledge a valid item count; no successful count was inferred.`)
    return 0
  }
  if (reply?.success === false || count < requested) warnings.push(`Safari ${kind} writer acknowledged ${count} of ${requested} requested items; remaining items were not reported as imported.`)
  for (const skipped of reply?.skipped ?? []) if (skipped.surface === kind) warnings.push(`Safari ${kind} writer skipped entries${skipped.reason ? `: ${skipped.reason}` : '.'}`)
  return count
}

export async function writeSafariSessionStores(options: {
  writer: SafariNativeStoreWriter
  bookmarks?: SafariBookmarkNode[]
  history?: SafariHistoryEntry[]
}): Promise<SafariStoreWriteResult> {
  const result: SafariStoreWriteResult = { imported: [], counts: {}, warnings: [] }
  let attempted = false
  if (options.bookmarks) {
    result.counts.bookmarks = 0
    const batches = importedBookmarkBatches(options.bookmarks)
    const importBookmarks = options.writer.importBookmarks?.bind(options.writer)
    if (!importBookmarks) {
      if (batches.length) result.warnings.push('This Electron build does not expose session.importBookmarks(); Safari bookmarks were skipped.')
    } else {
      for (const { parentId, nodes } of batches) {
        attempted = true
        try {
          // System roots select native destinations; source menus/reading lists/custom
          // folders remain whole. No catch-all grouping or folder-name inference.
          const reply = await importBookmarks(nodes, { parentId })
          result.counts.bookmarks += acknowledgedCount(reply, 'bookmarks', countSafariBookmarkLinks(nodes), result.warnings)
        } catch {
          result.warnings.push(`Safari bookmarks batch for parent ${parentId} failed; no count was acknowledged for that batch. Other destination batches were retained or attempted.`)
        }
      }
    }
  }
  if (options.history) {
    result.counts.history = 0
    const importHistory = options.writer.importHistory?.bind(options.writer)
    if (!importHistory) {
      if (options.history.length) result.warnings.push('This Electron build does not expose session.importHistory(); Safari history was skipped.')
    }
    else for (let offset = 0; offset < options.history.length; offset += 250) {
      const chunk = options.history.slice(offset, offset + 250)
      attempted = true
      try {
        const reply = await importHistory(chunk)
        result.counts.history += acknowledgedCount(reply, 'history', chunk.length, result.warnings)
      } catch {
        result.warnings.push('A Safari history chunk failed; earlier acknowledged writes were retained and later chunks were not attempted.')
        break
      }
    }
  }
  if (attempted) {
    try {
      if (options.writer.flushProfileStores) await options.writer.flushProfileStores()
      else {
        await options.writer._flushHistoryForTesting?.()
        options.writer.flushStorageData?.()
        if (!options.writer._flushHistoryForTesting) result.warnings.push('Safari writes were acknowledged, but this Electron build cannot confirm profile-store flush durability.')
      }
    } catch { result.warnings.push('Safari writes were acknowledged, but profile-store flushing failed; durability is unconfirmed.') }
  }
  for (const kind of ['bookmarks', 'history'] as const) if ((result.counts[kind] ?? 0) > 0) result.imported.push(kind)
  return result
}
