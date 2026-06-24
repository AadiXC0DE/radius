import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const browserSplitCellSource = readFileSync(
  new URL('../../src/renderer/features/shell/components/browser-split-cell.tsx', import.meta.url),
  'utf8',
)
const mainSource = readFileSync(
  new URL('../../src/main/index.ts', import.meta.url),
  'utf8',
)

test('split cell contentview pointer down focuses and dispatches native inactive-pane clicks', () => {
  assert.match(browserSplitCellSource, /const handlePointerDownCapture = React\.useCallback/)
  assert.match(browserSplitCellSource, /getContentViewEventTarget\(event\.target\)/)
  assert.match(browserSplitCellSource, /const shouldFocusForClickThrough = event\.button === 0 && !cellAlreadyFocused/)
  assert.match(browserSplitCellSource, /focusContentViewEventTarget\(contentViewTarget\)/)
  assert.match(browserSplitCellSource, /pendingContentViewClickReplayRef\.current = \{/)
  assert.match(browserSplitCellSource, /setPointerCapture/)
  assert.match(browserSplitCellSource, /focusLatestCell\('contentview-pointer-down-capture'\)/)
  assert.match(browserSplitCellSource, /const handlePointerUpCapture = React\.useCallback/)
  assert.match(browserSplitCellSource, /resolveSplitContentViewPointerReplay/)
  assert.match(browserSplitCellSource, /replayGuestPointerThrough\(pending, replayRequest, replayKind\)/)
  assert.match(browserSplitCellSource, /dispatchSplitContentViewClickThrough/)
  assert.match(browserSplitCellSource, /dragEndHostX/)
  assert.match(browserSplitCellSource, /targetWebContentsId/)
  assert.match(browserSplitCellSource, /guestX/)
  assert.match(browserSplitCellSource, /buildGuestClickReplayScript/)
  assert.match(browserSplitCellSource, /onPointerDownCapture=\{handlePointerDownCapture\}/)
  assert.match(browserSplitCellSource, /onPointerUpCapture=\{handlePointerUpCapture\}/)
  assert.match(browserSplitCellSource, /onFocusCapture=\{handleFocusCapture\}/)
  assert.match(browserSplitCellSource, /guest-focus-request/)
})

test('split cell contentview focus capture does not steal guest focus routing', () => {
  assert.match(browserSplitCellSource, /const handleFocusCapture = React\.useCallback/)
  assert.match(browserSplitCellSource, /\[CV\]\[H5\]\[H7\] browserSplitCell\.focusCapture/)
  assert.match(browserSplitCellSource, /getContentViewEventTarget\(event\.target\)/)
  assert.match(browserSplitCellSource, /if \(contentViewTarget\) return/)
  assert.match(browserSplitCellSource, /focusLatestCell\('focus-capture'\)/)
})

test('split contentview native bridge can replay drag-through mouse moves', () => {
  assert.match(mainSource, /const dragEndHostX = normalizeSplitClickThroughCoordinate\(request\?\.dragEndHostX\)/)
  assert.match(mainSource, /const hasDragEnd = dragEndHostX !== null && dragEndHostY !== null/)
  assert.match(mainSource, /splitClickThroughButtonDownModifier\(button\)/)
  assert.match(mainSource, /for \(let step = 1; step <= dragSteps; step \+= 1\)/)
  assert.match(mainSource, /main\.splitContentViewClickThrough\.beforeMouseDragMove/)
  assert.match(mainSource, /type: 'mouseMove'/)
  assert.match(mainSource, /\.\.\.mouseUpEvent/)
})
