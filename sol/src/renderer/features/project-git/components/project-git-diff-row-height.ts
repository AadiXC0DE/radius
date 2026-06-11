/**
 * Deterministic row-height model for the diff panel's virtual list. Rows are
 * monospace with a fixed line height, so heights are computable before
 * anything renders; the virtual list measures rendered rows and corrects any
 * residual estimate error with exact scroll anchoring. Kept free of renderer
 * imports so the arithmetic is unit-testable.
 */
import type { FileEntry, FileLoadState } from './project-git-diff-panel-types'

export const DIFF_ROW_HEADER_HEIGHT = 36
export const DIFF_ROW_LINE_HEIGHT = 22
// Pierre's stylesheet fixes [data-separator='line-info'] ("N unmodified
// lines" chips) at 32px — taller than a code line.
export const DIFF_ROW_HUNK_SEPARATOR_HEIGHT = 32
// [data-code] padding: --diffs-gap-block (8px) top + max(0, 8px - 6px) bottom.
export const DIFF_ROW_BODY_CHROME_HEIGHT = 10
export const DIFF_ROW_PLACEHOLDER_BODY_HEIGHT = 88
// Bodies that will load without user action reserve space from enumerate
// line stats before the patch arrives: changed lines plus one hunk's worth
// of context (3 lines either side) and its gap separator row.
export const DIFF_ROW_ESTIMATED_CONTEXT_LINES = 6

export function estimateDiffRowHeight(entry: FileEntry): number {
  return explainDiffRowHeight(entry).height
}

/** Estimate plus where it came from and its terms, for height instrumentation. */
export type DiffRowHeightExplanation = {
  source: 'parsed-metadata' | 'enumerate-hunk-stats' | 'heuristic-added-deleted' | 'heuristic-modified' | 'placeholder'
  height: number
  lineRows: number | null
  separators: number | null
}

export function explainDiffRowHeight(entry: FileEntry): DiffRowHeightExplanation {
  const metadata = entry.bodyMetadata
  if (metadata) {
    // The file-level unifiedLineCount also counts every unchanged line inside
    // the collapsed gaps before/between hunks, but each gap renders as a
    // single separator row: count only per-hunk patch lines plus one
    // separator per non-empty gap.
    let patchLineCount = 0
    let separatorCount = 0
    for (const hunk of metadata.hunks) {
      patchLineCount += hunk.unifiedLineCount
      if (hunk.collapsedBefore > 0) separatorCount += 1
    }
    return {
      source: 'parsed-metadata',
      height: DIFF_ROW_HEADER_HEIGHT
        + patchLineCount * DIFF_ROW_LINE_HEIGHT
        + separatorCount * DIFF_ROW_HUNK_SEPARATOR_HEIGHT
        + DIFF_ROW_BODY_CHROME_HEIGHT,
      lineRows: patchLineCount,
      separators: separatorCount,
    }
  }
  if (entry.hasLineStats && willLoadBodyWithoutUserAction(entry.load)) {
    const hunkStats = entry.patchHunkStats
    return {
      source: hunkStats
        ? 'enumerate-hunk-stats'
        : entry.status !== 'modified' ? 'heuristic-added-deleted' : 'heuristic-modified',
      height: DIFF_ROW_HEADER_HEIGHT + estimateAutoLoadDiffBodyHeight(entry),
      lineRows: hunkStats?.lineRowCount ?? null,
      separators: hunkStats?.separatorCount ?? null,
    }
  }
  // Deferred/binary/too-large/error rows keep rendering the placeholder body,
  // so the placeholder height is their steady state, not a transient.
  return {
    source: 'placeholder',
    height: DIFF_ROW_HEADER_HEIGHT + DIFF_ROW_PLACEHOLDER_BODY_HEIGHT,
    lineRows: null,
    separators: null,
  }
}

/**
 * Body-only estimate for a row whose patch is on its way. The loading
 * skeleton reserves this same height so the row measures what the virtual
 * list already reserved and the arriving body changes almost nothing.
 */
export function estimateAutoLoadDiffBodyHeight(
  entry: Pick<FileEntry, 'additions' | 'deletions' | 'status' | 'patchHunkStats'>,
): number {
  // Enumerate measured the patch's hunk headers: the row count and chip
  // count are exact, so the reservation matches the body that will arrive.
  const hunkStats = entry.patchHunkStats
  if (hunkStats) {
    return hunkStats.lineRowCount * DIFF_ROW_LINE_HEIGHT
      + hunkStats.separatorCount * DIFF_ROW_HUNK_SEPARATOR_HEIGHT
      + DIFF_ROW_BODY_CHROME_HEIGHT
  }
  const changedLines = entry.additions + entry.deletions
  // Added (incl. untracked) and deleted bodies render every line as a
  // change: no context lines, no gap chips.
  if (entry.status !== 'modified') {
    return changedLines * DIFF_ROW_LINE_HEIGHT + DIFF_ROW_BODY_CHROME_HEIGHT
  }
  return (changedLines + DIFF_ROW_ESTIMATED_CONTEXT_LINES) * DIFF_ROW_LINE_HEIGHT
    + DIFF_ROW_HUNK_SEPARATOR_HEIGHT
    + DIFF_ROW_BODY_CHROME_HEIGHT
}

function willLoadBodyWithoutUserAction(load: FileLoadState): boolean {
  return load.kind === 'pending' || load.kind === 'loading'
}
