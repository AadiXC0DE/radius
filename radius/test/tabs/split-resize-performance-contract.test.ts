import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

const radiusRoot = join(import.meta.dirname, '../..')
const splitBranchPath = join(
  radiusRoot,
  'src/renderer/features/shell/components/browser-split-branch.tsx',
)
const dragHandlePath = join(radiusRoot, 'src/renderer/shared/hooks/use-drag-handle.ts')
const browserShellCssPath = join(radiusRoot, 'src/renderer/shared/styles/browser-shell.css')
const contentviewRuntimePath = join(
  radiusRoot,
  'src/renderer/features/tabs/hooks/use-contentview-runtime.ts',
)

test('split resize updates pane flex weights live without native commits in the pointer-move hot path', async () => {
  const [branch, dragHandle, css, contentviewRuntime] = await Promise.all([
    readFile(splitBranchPath, 'utf8'),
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
  assert.doesNotMatch(branch, /browser-split-resize-preview/)
  assert.doesNotMatch(css, /\.browser-split-resize-preview/)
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
