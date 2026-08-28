/**
 * Deterministic row-height model for the diff panel's virtual list. Rows are
 * monospace with a fixed line height, so heights are computable before
 * anything renders; the virtual list measures rendered rows and corrects any
 * residual estimate error with exact scroll anchoring. Kept free of renderer
 * imports so the arithmetic is unit-testable.
 */
import type { FileEntry, FileLoadState } from './project-git-diff-panel-types'

// The file header content is h-8 (32px) + py-1 (8px) = 40px; its min-h-9
// is a floor, not the rendered height (instrumented headerPx: 40).
export const DIFF_ROW_HEADER_HEIGHT = 40
export const DIFF_ROW_LINE_HEIGHT = 22
// Pierre's stylesheet fixes [data-separator='line-info'] ("N unmodified
// lines" chips) at 32px plus margin-block: --diffs-gap-block (8px), of which
// one margin is rendered per chip after collapsing: 40px each.
export const DIFF_ROW_HUNK_SEPARATOR_HEIGHT = 40
// Partial (patch-parsed) diffs render each hunk as its own code block;
// consecutive blocks are separated by an extra --diffs-gap-block.
export const DIFF_ROW_HUNK_BLOCK_GAP_HEIGHT = 8
// Residual block padding. Calibrated against rendered rows: with the terms
// above, measured ready-row heights match this model exactly (instrumented
// 2026-06-11 across 11 files; see ATTEMPTS.md in rebuild-radius-diff-panel).
export const DIFF_ROW_BODY_CHROME_HEIGHT = 2
// Deferred and too-large cards render at 103px content + 2px borders
// (instrumented placeholderBodyPx: 105).
export const DIFF_ROW_PLACEHOLDER_BODY_HEIGHT = 105
// Compact one-line notices use leading-4 (16px), py-2 (16px total), and the
// placeholder wrapper's two 1px borders. Keeping this deterministic avoids a
// 71px correction for every binary file first encountered while scrolling.
export const DIFF_ROW_COMPACT_MESSAGE_BODY_HEIGHT = 34
// Bodies that will load without user action reserve space from enumerate
// line stats before the patch arrives: changed lines plus one hunk's worth
// of context (3 lines either side) and its gap separator row.
export const DIFF_ROW_ESTIMATED_CONTEXT_LINES = 6

/** Rendered body height for a unified patch body with known shape. */
export function computeDiffBodyHeight(lineRows: number, separators: number, hunks: number): number {
  return lineRows * DIFF_ROW_LINE_HEIGHT
    + separators * DIFF_ROW_HUNK_SEPARATOR_HEIGHT
    + Math.max(0, hunks - 1) * DIFF_ROW_HUNK_BLOCK_GAP_HEIGHT
    + DIFF_ROW_BODY_CHROME_HEIGHT
}

export function estimateDiffRowHeight(entry: FileEntry, collapsed = false): number {
  return explainDiffRowHeight(entry, collapsed).height
}

/** Estimate plus where it came from and its terms, for height instrumentation. */
export type DiffRowHeightExplanation = {
  source: 'collapsed' | 'parsed-metadata' | 'enumerate-hunk-stats' | 'heuristic-added-deleted' | 'heuristic-modified' | 'compact-message' | 'placeholder'
  height: number
  lineRows: number | null
  separators: number | null
}

export function explainDiffRowHeight(entry: FileEntry, collapsed = false): DiffRowHeightExplanation {
  if (collapsed) {
    return {
      source: 'collapsed',
      height: DIFF_ROW_HEADER_HEIGHT,
      lineRows: null,
      separators: null,
    }
  }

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
        + computeDiffBodyHeight(patchLineCount, separatorCount, metadata.hunks.length),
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
  if (entry.load.kind === 'binary' || entry.load.kind === 'error') {
    return {
      source: 'compact-message',
      height: DIFF_ROW_HEADER_HEIGHT + DIFF_ROW_COMPACT_MESSAGE_BODY_HEIGHT,
      lineRows: null,
      separators: null,
    }
  }
  // Deferred and too-large rows keep rendering the full placeholder body,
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
    return computeDiffBodyHeight(hunkStats.lineRowCount, hunkStats.separatorCount, hunkStats.hunkCount)
  }
  const changedLines = entry.additions + entry.deletions
  // Added (incl. untracked) and deleted bodies render every line as a
  // change: no context lines, no gap chips.
  if (entry.status !== 'modified') {
    return computeDiffBodyHeight(changedLines, 0, 1)
  }
  return computeDiffBodyHeight(changedLines + DIFF_ROW_ESTIMATED_CONTEXT_LINES, 1, 1)
}

function willLoadBodyWithoutUserAction(load: FileLoadState): boolean {
  return load.kind === 'pending' || load.kind === 'loading'
}
