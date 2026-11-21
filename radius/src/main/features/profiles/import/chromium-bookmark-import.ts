import { readChromiumBookmarks, type ExtractedBookmarkNode } from '@inspector/profile-extractor'
import { importedBookmarkBatches } from './imported-bookmark-roots'

export type ChromiumBookmarkDestination = {
  importBookmarks(tree: ExtractedBookmarkNode[], options?: Record<string, unknown>): Promise<{
    success?: boolean
    counts?: Record<string, number>
    warnings?: string[]
    skipped?: Array<{ surface?: string; count?: number; reason?: string }>
  }>
  flushProfileStores?: () => Promise<void>
}

/** Local and account bookmark files are distinct source trees. Disable raw
 * bookmark copy when using this writer, otherwise the same tree is imported twice. */
export async function importChromiumBookmarksToProfile(
  sourceProfilePath: string,
  destination: unknown,
): Promise<{ count: number; warnings: string[]; expectedWarnings?: string[] }> {
  if (!destination || typeof destination !== 'object') throw new Error('Native bookmark session is unavailable.')
  // Electron forks expose this extension outside the upstream Session type.
  // Validate the boundary instead of asserting an upstream Session implements it.
  const writer = destination as Partial<ChromiumBookmarkDestination>
  const read = readChromiumBookmarks(sourceProfilePath)
  const warnings = read.warnings.map(entry => `${entry.code}: ${entry.message}`)
  // A profile with no bookmark file has no bookmarks to bring in.
  const empty = read.status === 'missing' ? ['No bookmark stores were found in the selected source profile.'] : []
  warnings.push(...empty)
  if (!read.value.length) return { count: 0, warnings, ...(empty.length ? { expectedWarnings: empty } : {}) }
  if (typeof writer.importBookmarks !== 'function') throw new Error('Native bookmark import is unavailable.')
  let count = 0
  for (const batch of importedBookmarkBatches<ExtractedBookmarkNode>(read.value)) {
    const result = await writer.importBookmarks(batch.nodes, { parentId: batch.parentId })
    if (result.success === false) throw new Error('Native bookmark import failed; its destination was retained for recovery.')
    const written = result.counts?.bookmarkUrls ?? result.counts?.bookmarks
    if (typeof written !== 'number' || !Number.isSafeInteger(written) || written < 0) throw new Error('Native bookmark import did not return an acknowledged bookmark count.')
    count += written
    warnings.push(...(result.warnings ?? []))
    for (const skip of result.skipped ?? []) warnings.push(`Bookmark import skipped ${skip.count ?? 'some'} ${skip.surface ?? 'bookmarks'}: ${skip.reason ?? 'rejected by destination'}.`)
  }
  if (typeof writer.flushProfileStores === 'function') await writer.flushProfileStores()
  return { count, warnings }
}
