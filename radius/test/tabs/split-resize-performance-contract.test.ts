import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

const radiusRoot = join(import.meta.dirname, '../..')
const splitBranchPath = join(
  radiusRoot,
  'src/renderer/features/shell/components/browser-split-branch.tsx',
)
const splitResizeHandlePath = join(
  radiusRoot,
  'src/renderer/features/shell/components/browser-split-resize-handle.tsx',
)
const dragHandlePath = join(radiusRoot, 'src/renderer/shared/hooks/use-drag-handle.ts')
const browserShellCssPath = join(radiusRoot, 'src/renderer/shared/styles/browser-shell.css')
const contentviewRuntimePath = join(
  radiusRoot,
  'src/renderer/features/tabs/hooks/use-contentview-runtime.ts',
)

test('split resize updates pane flex weights live without native commits in the pointer-move hot path', async () => {
  const [branch, splitResizeHandle, dragHandle, css, contentviewRuntime] = await Promise.all([
    readFile(splitBranchPath, 'utf8'),
    readFile(splitResizeHandlePath, 'utf8'),
    readFile(dragHandlePath, 'utf8'),
    readFile(browserShellCssPath, 'utf8'),
    readFile(contentviewRuntimePath, 'utf8'),
  ])

  const changeStart = branch.indexOf('const handleChange = React.useCallback(')
  assert.notEqual(changeStart, -1, 'split resize handleChange should exist')
  const changeEnd = branch.indexOf('const commitPendingSizes = React.useCallback(', changeStart)
  assert.notEqual(changeEnd, -1, 'split resize commit should follow handleChange')
  const changeSource = branch.slice(changeStart, changeEnd)

  assert.match(branch, /const childElementsRef = React\.useRef<Array<HTMLDivElement \| null>>\(\[\]\)/)
  assert.match(branch, /const pendingSizesRef = React\.useRef<number\[] \| null>\(null\)/)
  assert.match(branch, /const resizeFrameRef = React\.useRef<number \| null>\(null\)/)
  assert.match(branch, /window\.requestAnimationFrame\(\(\) => \{/)
  assert.match(branch, /beforeElement\.style\.flexGrow = String\(nextSizes\[beforeIndex\]\)/)
  assert.match(branch, /afterElement\.style\.flexGrow = String\(nextSizes\[beforeIndex \+ 1\]\)/)
  assert.match(branch, /resolveSplitResize\(\{/)
  assert.match(branch, /scheduleLiveResize\(resolved\.sizes\)/)
  assert.match(branch, /onDragEnd: commitPendingSizes/)
  assert.match(
    branch,
    /const commitPendingSizes = React\.useCallback\([\s\S]*setSplitSizes\(splitId, next\)/,
    'the final split sizes should still be persisted after the gesture',
  )
  assert.match(
    branch,
    /next\.every\(\(size, index\) => size === start\[index\]\)/,
    'a pointer press without a size change should not create a native transaction',
  )
  assert.doesNotMatch(
    changeSource,
    /setSplitSizes\(/,
    'pointer moves should update DOM layout without persisting native tab state',
  )

  assert.match(dragHandle, /onDragEnd\?: \(\) => void/)
  assert.match(dragHandle, /onDragEndRef\.current\?\.\(\)/)
  assert.match(branch, /isDragging=\{isDragging\}/)
  assert.match(branch, /const focusedCellId = activeCellId \?\? \(/)
  assert.match(branch, /focusedSide=\{resolveSplitResizeFocusedSide\(\{/)
  assert.match(splitResizeHandle, /data-dragging=\{isDragging \? 'true' : 'false'\}/)
  assert.match(splitResizeHandle, /data-focused-side=\{focusedSide\}/)
  assert.doesNotMatch(branch, /browser-split-resize-preview/)
  assert.doesNotMatch(css, /\.browser-split-resize-preview/)
  assert.match(
    css,
    /\.browser-split-resize-handle\s*\{[^}]*z-index:\s*30;[^}]*flex:\s*0 0 6px;[^}]*justify-content:\s*center;/s,
    'the split resize handle should use a compact centered gutter above the pane focus ring',
  )
  assert.match(
    css,
    /\.browser-split-resize-handle\[data-axis='horizontal'\]\s*\{[^}]*width:\s*6px;/s,
    'the horizontal divider should not reserve space for two simultaneous focus rings',
  )
  assert.match(
    css,
    /\.browser-split-resize-handle\[data-axis='vertical'\]\s*\{[^}]*height:\s*6px;/s,
    'the vertical divider should not reserve space for two simultaneous focus rings',
  )
  assert.match(
    css,
    /\.browser-split-resize-handle\[data-axis='horizontal'\]::before\s*\{[^}]*inset:\s*0 -1\.5px;/s,
    'the compact horizontal gutter should retain a 9px pointer target',
  )
  assert.match(
    css,
    /\.browser-split-resize-handle\[data-axis='horizontal'\] \.browser-split-resize-affordance\s*\{[^}]*width:\s*4px;[^}]*height:\s*min\(48px, 72%\);[^}]*transform:\s*scaleY\(0\.82\);/s,
    'the vertical grip should be thicker while starting from a compact resting scale',
  )
  assert.match(
    css,
    /\.browser-split-resize-handle\[data-axis='vertical'\] \.browser-split-resize-affordance\s*\{[^}]*width:\s*min\(48px, 72%\);[^}]*height:\s*4px;[^}]*transform:\s*scaleX\(0\.82\);/s,
    'the horizontal grip should match the vertical grip thickness and animation',
  )
  assert.match(
    css,
    /\.browser-split-resize-affordance\s*\{[^}]*position:\s*relative;[^}]*z-index:\s*1;/s,
    'the visible grip should establish its own layer above the active pane outline',
  )
  assert.match(
    css,
    /\[data-axis='horizontal'\]\[data-focused-side='before'\][^{]*\{[^}]*translate:\s*1\.5px 0;/s,
    'the grip should move away from a focused pane before a horizontal divider',
  )
  assert.match(
    css,
    /\[data-axis='horizontal'\]\[data-focused-side='after'\][^{]*\{[^}]*translate:\s*-1\.5px 0;/s,
    'the grip should move away from a focused pane after a horizontal divider',
  )
  assert.match(
    css,
    /\.browser-split-resize-handle\[data-dragging='true'\] \.browser-split-resize-affordance\s*\{[^}]*opacity:\s*1;/s,
    'the grip should remain visible after the pointer leaves the handle during a drag',
  )
  assert.match(
    css,
    /\.browser-split-resize-handle\[data-axis='horizontal'\]\[data-dragging='true'\][^{]*\{[^}]*transform:\s*scaleY\(1\.08\);/s,
    'the grip should grow subtly along its length while dragging',
  )
  assert.match(
    contentviewRuntime,
    /const focusedLeaf = getFocusedLeaf\(tabSlotsRef\.current\)[\s\S]*workspaceModel\.setSplitSizes\(splitId, sizes, focusedLeaf\?\.tabId\)/,
    'resize transactions should anchor to the synchronous focused-cell state',
  )
  assert.doesNotMatch(
    contentviewRuntime,
    /type: 'setSplitSizes',[\s\S]*anchor: getFocusedLeaf\(tabSlots\)\?\.tabId/,
    'resize transactions must not use a stale rendered tabSlots closure',
  )
})
