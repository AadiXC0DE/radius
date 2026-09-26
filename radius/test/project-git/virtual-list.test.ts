import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  areVisibleRangesEqual,
  computeRowOffsets,
  createVirtualListLayout,
  dropStaleMeasurements,
  findRowIndexAt,
  findVisibleRange,
  resolveAnchoredScrollTop,
  shouldRecordMeasuredHeight,
  type VirtualListMeasurementSnapshot,
} from '../../src/renderer/features/project-git/diff/components/project-git-virtual-list'
import {
  DIFF_ROW_BODY_CHROME_HEIGHT,
  DIFF_ROW_COMPACT_MESSAGE_BODY_HEIGHT,
  DIFF_ROW_ESTIMATED_CONTEXT_LINES,
  DIFF_ROW_HEADER_HEIGHT,
  DIFF_ROW_HUNK_BLOCK_GAP_HEIGHT,
  DIFF_ROW_HUNK_SEPARATOR_HEIGHT,
  DIFF_ROW_LINE_HEIGHT,
  DIFF_ROW_PLACEHOLDER_BODY_HEIGHT,
  computeDiffBodyHeight,
  estimateDiffRowHeight,
  explainDiffRowHeight,
} from '../../src/renderer/features/project-git/diff/lib/project-git-diff-row-height'
import type { FileEntry } from '../../src/renderer/features/project-git/diff/lib/project-git-diff-panel-types'
import { parsePatchToMetadata } from '../../src/renderer/features/project-git/project-git-patch-parse'

test('computeRowOffsets builds prefix sums with the total at the end', () => {
  assert.deepEqual(computeRowOffsets([]), [0])
  assert.deepEqual(computeRowOffsets([10, 20, 5]), [0, 10, 30, 35])
})

test('findRowIndexAt locates the row containing a pixel offset', () => {
  const offsets = computeRowOffsets([10, 20, 5])
  assert.equal(findRowIndexAt(offsets, -50), 0)
  assert.equal(findRowIndexAt(offsets, 0), 0)
  assert.equal(findRowIndexAt(offsets, 9.5), 0)
  assert.equal(findRowIndexAt(offsets, 10), 1)
  assert.equal(findRowIndexAt(offsets, 29), 1)
  assert.equal(findRowIndexAt(offsets, 30), 2)
  // Past the end clamps to the last row.
  assert.equal(findRowIndexAt(offsets, 10_000), 2)
})

test('findVisibleRange covers the viewport plus overscan and clamps to bounds', () => {
  const offsets = computeRowOffsets(Array.from({ length: 100 }, () => 50))

  const top = findVisibleRange(offsets, 0, 200, 0)
  assert.equal(top.startIndex, 0)
  assert.equal(top.endIndex, 4)

  const middle = findVisibleRange(offsets, 1000, 200, 100)
  assert.equal(middle.startIndex, 18)
  assert.equal(middle.endIndex, 26)

  const bottom = findVisibleRange(offsets, 4900, 200, 600)
  assert.equal(bottom.endIndex, 99)

  const empty = findVisibleRange(computeRowOffsets([]), 0, 200, 600)
  assert.equal(empty.endIndex, -1)
})

test('visible range stays small for a huge diff', () => {
  // 5,000 files at ~300px each: only the viewport window should render.
  const offsets = computeRowOffsets(Array.from({ length: 5_000 }, () => 300))
  const range = findVisibleRange(offsets, 750_000, 900, 600)
  const renderedRows = range.endIndex - range.startIndex + 1
  assert.ok(renderedRows <= 9, `expected <= 9 rendered rows, got ${renderedRows}`)
})

test('scroll-only range queries reuse one warmed large-list layout', () => {
  const rows = Array.from({ length: 5_000 }, (_, index) => ({
    key: `file-${index}`,
    estimatedHeight: 300 + (index % 3),
  }))
  let measurementReads = 0
  const measuredHeights = new Map<string, number>([['file-10', 420]])
  const measuredHeightReader: ReadonlyMap<string, number> = {
    get size() {
      return measuredHeights.size
    },
    get(key: string) {
      measurementReads += 1
      return measuredHeights.get(key)
    },
    has: (key: string) => measuredHeights.has(key),
    entries: () => measuredHeights.entries(),
    keys: () => measuredHeights.keys(),
    values: () => measuredHeights.values(),
    forEach: (callback, thisArg) => measuredHeights.forEach(callback, thisArg),
    [Symbol.iterator]: () => measuredHeights[Symbol.iterator](),
  }

  const layout = createVirtualListLayout(rows, measuredHeightReader)
  assert.equal(measurementReads, rows.length)
  assert.equal(layout.offsets[11] - layout.offsets[10], 420)

  for (let scrollTop = 0; scrollTop < layout.totalHeight; scrollTop += 137) {
    findVisibleRange(layout.offsets, scrollTop, 900, 600)
  }
  assert.equal(
    measurementReads,
    rows.length,
    'scroll queries must binary-search cached offsets without rebuilding row heights',
  )
})

test('visible range updates are published only when rendered indices change', () => {
  const offsets = computeRowOffsets(Array.from({ length: 100 }, () => 100))
  const initial = findVisibleRange(offsets, 1_000, 500, 600)
  const sameRows = findVisibleRange(offsets, 1_001, 500, 600)
  const nextRows = findVisibleRange(offsets, 1_101, 500, 600)

  assert.equal(areVisibleRangesEqual(initial, sameRows), true)
  assert.equal(areVisibleRangesEqual(initial, nextRows), false)
})

test('anchor correction preserves the top row only across changed layouts', () => {
  const rows = [
    { key: 'a', estimatedHeight: 100 },
    { key: 'b', estimatedHeight: 100 },
    { key: 'c', estimatedHeight: 100 },
  ]
  const previousLayout = createVirtualListLayout(rows, new Map())
  const nextLayout = createVirtualListLayout(rows, new Map([['a', 120]]))

  assert.equal(resolveAnchoredScrollTop(previousLayout, nextLayout, 150), 170)

  const withoutAnchor = createVirtualListLayout(rows.slice(2), new Map())
  assert.equal(resolveAnchoredScrollTop(previousLayout, withoutAnchor, 150), null)
})

test('first-seen rows do not invalidate layout when warmed heights are exact', () => {
  assert.equal(shouldRecordMeasuredHeight(undefined, 145, 145), false)
  assert.equal(shouldRecordMeasuredHeight(undefined, 145, 145.5), false)
  assert.equal(shouldRecordMeasuredHeight(undefined, 145, 146), true)
  assert.equal(shouldRecordMeasuredHeight(146, 145, 146), false)
})

test('an estimate change drops the stale measurement so space opens immediately', () => {
  const previousMeasurements = new Map<string, VirtualListMeasurementSnapshot>()
  const measured = new Map<string, number>()

  // First render: placeholder estimates, row "a" gets measured.
  assert.equal(dropStaleMeasurements([
    { key: 'a', estimatedHeight: 124 },
    { key: 'b', estimatedHeight: 124 },
  ], previousMeasurements, measured), false)
  measured.set('a', 126)

  // Same estimates re-render: the measurement stays authoritative.
  assert.equal(dropStaleMeasurements([
    { key: 'a', estimatedHeight: 124 },
    { key: 'b', estimatedHeight: 124 },
  ], previousMeasurements, measured), false)
  assert.equal(measured.get('a'), 126)

  // Row "a" transitions (placeholder -> loading skeleton): its content is
  // about to change, so the stale 126px measurement must not pin the row.
  assert.equal(dropStaleMeasurements([
    { key: 'a', estimatedHeight: 420 },
    { key: 'b', estimatedHeight: 124 },
  ], previousMeasurements, measured), true)
  assert.equal(measured.has('a'), false)

  // An estimate change with no measurement on record reports nothing dropped.
  assert.equal(dropStaleMeasurements([
    { key: 'a', estimatedHeight: 900 },
    { key: 'b', estimatedHeight: 124 },
  ], previousMeasurements, measured), false)
})

test('a measurement identity change drops stale measurements even when the estimate is unchanged', () => {
  const previousMeasurements = new Map<string, VirtualListMeasurementSnapshot>()
  const measured = new Map<string, number>()

  assert.equal(dropStaleMeasurements([
    { key: 'a', estimatedHeight: 258, measurementIdentity: 'pending' },
    { key: 'b', estimatedHeight: 124, measurementIdentity: 'pending' },
  ], previousMeasurements, measured), false)
  measured.set('a', 40)

  assert.equal(dropStaleMeasurements([
    { key: 'a', estimatedHeight: 258, measurementIdentity: 'ready:body-cache-key' },
    { key: 'b', estimatedHeight: 124, measurementIdentity: 'pending' },
  ], previousMeasurements, measured), true)
  assert.equal(measured.has('a'), false)
})

test('dropStaleMeasurements prunes estimates and measurements for removed rows', () => {
  const previousMeasurements = new Map<string, VirtualListMeasurementSnapshot>()
  const measured = new Map<string, number>()

  dropStaleMeasurements([{ key: 'a', estimatedHeight: 124 }], previousMeasurements, measured)
  measured.set('a', 126)
  dropStaleMeasurements([{ key: 'b', estimatedHeight: 124 }], previousMeasurements, measured)
  assert.deepEqual(Array.from(previousMeasurements.keys()), ['b'])
  assert.equal(measured.has('a'), false, 'measurements for removed rows are pruned too')

  // A removed row's estimate history is gone: when it comes back with a
  // different estimate there is nothing stale to drop.
  measured.set('a', 126)
  assert.equal(dropStaleMeasurements([
    { key: 'a', estimatedHeight: 900 },
    { key: 'b', estimatedHeight: 124 },
  ], previousMeasurements, measured), false)
  assert.equal(measured.get('a'), 126)
})

function makeFileEntry(overrides: Partial<FileEntry> = {}): FileEntry {
  return {
    path: 'src/example.ts',
    status: 'modified',
    additions: 0,
    deletions: 0,
    hasLineStats: true,
    baseBlobOid: 'base-oid',
    currentBlobOid: 'current-oid',
    isBinary: false,
    revision: 'rev-1',
    key: 'unstaged:src/example.ts',
    mode: 'unstaged',
    exactBodyKey: 'exact-key',
    revisionBodyKey: 'revision-key',
    bodyFamilyKey: 'family-key',
    bodyMetadata: null,
    load: { kind: 'pending' },
    ...overrides,
  }
}

// Two hunks deep inside a large file: 499 unchanged lines before the first
// hunk and 393 between the hunks, both rendered as single separator rows.
const DEEP_FILE_PATCH = [
  'diff --git a/src/example.ts b/src/example.ts',
  'index 1111111..2222222 100644',
  '--- a/src/example.ts',
  '+++ b/src/example.ts',
  '@@ -500,7 +500,8 @@ function nearTheMiddle() {',
  ' context1',
  ' context2',
  ' context3',
  '-old line',
  '+new line',
  '+added line',
  ' context4',
  ' context5',
  ' context6',
  '@@ -900,6 +901,7 @@ function nearTheEnd() {',
  ' context1',
  ' context2',
  ' context3',
  '+another added line',
  ' context4',
  ' context5',
  ' context6',
  '',
].join('\n')

test('loaded rows are estimated from per-hunk patch lines, not collapsed gap lines', () => {
  const metadata = parsePatchToMetadata(DEEP_FILE_PATCH, 'src/example.ts', 'test-cache-key')
  const entry = makeFileEntry({
    additions: 3,
    deletions: 1,
    bodyMetadata: metadata,
    load: { kind: 'ready', metadata },
  })

  // 9 patch lines in the first hunk, 7 in the second; the file-level count
  // additionally carries the 499 + 393 collapsed gap lines that render as
  // one separator row each.
  const patchLines = 9 + 7
  assert.equal(metadata.unifiedLineCount, 499 + 9 + 393 + 7)
  assert.equal(
    estimateDiffRowHeight(entry),
    DIFF_ROW_HEADER_HEIGHT
      + patchLines * DIFF_ROW_LINE_HEIGHT
      + 2 * DIFF_ROW_HUNK_SEPARATOR_HEIGHT
      + DIFF_ROW_HUNK_BLOCK_GAP_HEIGHT
      + DIFF_ROW_BODY_CHROME_HEIGHT,
  )
  assert.equal(
    estimateDiffRowHeight(entry),
    DIFF_ROW_HEADER_HEIGHT + computeDiffBodyHeight(patchLines, 2, 2),
  )
})

test('a hunk at the top of the file reserves no separator row', () => {
  const patch = [
    'diff --git a/src/example.ts b/src/example.ts',
    'index 1111111..2222222 100644',
    '--- a/src/example.ts',
    '+++ b/src/example.ts',
    '@@ -1,3 +1,4 @@',
    ' context1',
    '+added line',
    ' context2',
    ' context3',
    '',
  ].join('\n')
  const metadata = parsePatchToMetadata(patch, 'src/example.ts', 'test-cache-key')
  const entry = makeFileEntry({
    additions: 1,
    bodyMetadata: metadata,
    load: { kind: 'ready', metadata },
  })

  assert.equal(
    estimateDiffRowHeight(entry),
    DIFF_ROW_HEADER_HEIGHT + 4 * DIFF_ROW_LINE_HEIGHT + DIFF_ROW_BODY_CHROME_HEIGHT,
  )
})

test('unloaded auto-loading rows reserve space from enumerate line stats', () => {
  const expected = DIFF_ROW_HEADER_HEIGHT
    + (150 + DIFF_ROW_ESTIMATED_CONTEXT_LINES) * DIFF_ROW_LINE_HEIGHT
    + DIFF_ROW_HUNK_SEPARATOR_HEIGHT
    + DIFF_ROW_BODY_CHROME_HEIGHT

  const pending = makeFileEntry({ additions: 120, deletions: 30 })
  assert.equal(estimateDiffRowHeight(pending), expected)

  const loading = makeFileEntry({ additions: 120, deletions: 30, load: { kind: 'loading' } })
  assert.equal(estimateDiffRowHeight(loading), expected)
})

test('added and deleted files reserve no context lines or gap chips', () => {
  // Untracked files never have hunk stats; their bodies render every line
  // as a change with nothing collapsed.
  const untracked = makeFileEntry({ status: 'added', additions: 73, deletions: 0 })
  assert.equal(
    estimateDiffRowHeight(untracked),
    DIFF_ROW_HEADER_HEIGHT + 73 * DIFF_ROW_LINE_HEIGHT + DIFF_ROW_BODY_CHROME_HEIGHT,
  )

  const deleted = makeFileEntry({ status: 'deleted', additions: 0, deletions: 40, patchHunkStats: null })
  assert.equal(
    estimateDiffRowHeight(deleted),
    DIFF_ROW_HEADER_HEIGHT + 40 * DIFF_ROW_LINE_HEIGHT + DIFF_ROW_BODY_CHROME_HEIGHT,
  )
})

test('enumerate hunk stats make the unloaded reservation exact', () => {
  // DEEP_FILE_PATCH's shape: 16 unified rows across 2 hunks, both gapped.
  const hunkStats = { patchBytes: 480, hunkCount: 2, lineRowCount: 16, separatorCount: 2 }
  const pending = makeFileEntry({
    additions: 3,
    deletions: 1,
    patchHunkStats: hunkStats,
  })

  assert.equal(
    estimateDiffRowHeight(pending),
    DIFF_ROW_HEADER_HEIGHT + computeDiffBodyHeight(16, 2, 2),
  )

  // Once the parsed body arrives, the metadata estimate must agree with the
  // hunk-stats reservation so the swap moves nothing.
  const loaded = makeFileEntry({
    additions: 3,
    deletions: 1,
    patchHunkStats: hunkStats,
    bodyMetadata: parsePatchToMetadata(DEEP_FILE_PATCH, 'src/example.ts', 'test-cache-key'),
    load: { kind: 'loading' },
  })
  assert.equal(estimateDiffRowHeight(pending), estimateDiffRowHeight(loaded))
})

test('separator height constant matches the height Pierre actually renders chips at', () => {
  const pierreStylesheet = readFileSync(
    join(process.cwd(), 'node_modules/@pierre/diffs/dist/style.js'),
    'utf8',
  ).replaceAll('\\"', '"')
  const separatorHeight = pierreStylesheet.match(
    /\[data-separator=['"]line-info['"]\][^{}]*\{[^{}]*?height: (\d+)px/,
  )
  assert.ok(separatorHeight, "Pierre stylesheet no longer declares a line-info separator height — re-derive DIFF_ROW_HUNK_SEPARATOR_HEIGHT")
  // Chips also carry margin-block: --diffs-gap-block (8px), of which one
  // margin survives collapsing — re-derive if Pierre drops the margin rule.
  assert.match(pierreStylesheet, /\[data-separator=['"]line-info['"]\][\s\S]{0,80}?margin-block: var\(--diffs-gap-block/)
  assert.equal(DIFF_ROW_HUNK_SEPARATOR_HEIGHT, Number(separatorHeight[1]) + 8)
})

test('the body model reproduces instrumented real-world rendered heights', () => {
  // Measured via the height trace on 2026-06-11 (ready-state ResizeObserver
  // row heights, minus the 40px file header — headerPx instrumented). If
  // this fails after a Pierre upgrade, re-run the instrumentation and
  // recalibrate the model terms.
  const measured = [
    { lineRows: 8, separators: 1, hunks: 1, bodyHeight: 258 - DIFF_ROW_HEADER_HEIGHT },
    { lineRows: 25, separators: 2, hunks: 3, bodyHeight: 688 - DIFF_ROW_HEADER_HEIGHT },
    { lineRows: 26, separators: 2, hunks: 2, bodyHeight: 702 - DIFF_ROW_HEADER_HEIGHT },
    { lineRows: 106, separators: 6, hunks: 6, bodyHeight: 2654 - DIFF_ROW_HEADER_HEIGHT },
    { lineRows: 16, separators: 2, hunks: 2, bodyHeight: 482 - DIFF_ROW_HEADER_HEIGHT },
  ]
  for (const sample of measured) {
    assert.equal(
      computeDiffBodyHeight(sample.lineRows, sample.separators, sample.hunks),
      sample.bodyHeight,
      `body model mismatch for ${JSON.stringify(sample)}`,
    )
  }
})

test('rows whose placeholder is the steady state keep the placeholder height', () => {
  const placeholderHeight = DIFF_ROW_HEADER_HEIGHT + DIFF_ROW_PLACEHOLDER_BODY_HEIGHT

  const deferred = makeFileEntry({
    additions: 120,
    deletions: 30,
    load: { kind: 'deferred', reason: 'manual-load', canLoad: true },
  })
  assert.equal(estimateDiffRowHeight(deferred), placeholderHeight)

  const binary = makeFileEntry({ isBinary: true, load: { kind: 'binary' } })
  assert.equal(
    estimateDiffRowHeight(binary),
    DIFF_ROW_HEADER_HEIGHT + DIFF_ROW_COMPACT_MESSAGE_BODY_HEIGHT,
  )

  const error = makeFileEntry({ load: { kind: 'error', message: 'Failed to load.' } })
  assert.equal(
    estimateDiffRowHeight(error),
    DIFF_ROW_HEADER_HEIGHT + DIFF_ROW_COMPACT_MESSAGE_BODY_HEIGHT,
  )

  const statless = makeFileEntry({ hasLineStats: false })
  assert.equal(estimateDiffRowHeight(statless), placeholderHeight)
})

test('collapsed file rows reserve only the file header height', () => {
  const entry = makeFileEntry({ additions: 120, deletions: 30 })

  assert.equal(estimateDiffRowHeight(entry, true), DIFF_ROW_HEADER_HEIGHT)
  assert.equal(explainDiffRowHeight(entry, true).source, 'collapsed')
})
