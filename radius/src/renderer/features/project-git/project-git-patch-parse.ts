/**
 * Shared single-file git-patch parsing, used by the parse worker and by the
 * client's same-thread fallback. Kept free of worker globals so both
 * contexts can import it.
 */
import { processFile, type FileDiffMetadata } from '@pierre/diffs'

export function parsePatchToMetadata(
  patch: string,
  name: string,
  cacheKey: string,
): FileDiffMetadata {
  const metadata = processFile(patch, { cacheKey, isGitDiff: true })
  if (!metadata) {
    throw new Error('Failed to parse the file patch.')
  }
  // Patch headers carry git-root-relative paths; the panel works in
  // project-relative paths. The name only feeds language detection and
  // display, so normalize it to the requested one.
  metadata.name = name
  return metadata
}
