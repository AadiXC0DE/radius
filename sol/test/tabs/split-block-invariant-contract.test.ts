import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')
const workspaceRoot = resolve(repoRoot, '..')

function readRepoFile(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

function readWorkspaceFile(path: string): string {
  return readFileSync(resolve(workspaceRoot, path), 'utf8')
}

function sliceBetween(source: string, startMarker: string, endMarker: string): string {
  const start = source.indexOf(startMarker)
  assert.notEqual(start, -1, `missing start marker: ${startMarker}`)
  const end = source.indexOf(endMarker, start)
  assert.notEqual(end, -1, `missing end marker: ${endMarker}`)
  return source.slice(start, end)
}

// Invariant under test: split members are always contiguous in the native
// strip order (a split occupies one logical strip position), and Sol tab
// traversal steps over slots — one stop per split — instead of raw strip ids.

test('fork splitTabs flattens the strip to slot-major order when a split forms', () => {
  const source = readWorkspaceFile('electron-dev/src/electron/lib/renderer/web-contents/web-contents.ts')
  const splitTabs = sliceBetween(source, '\n  splitTabs(', '\n  splitTabWithNewTab(')
  const compiler = sliceBetween(
    source,
    'function compileNativeTabStripTransactionPlan(',
    'function liveHandles()',
  )

  assert.match(splitTabs, /webContents\.applyTabTransaction\(\{/)
  assert.match(splitTabs, /type: 'splitTabs'/)
  assert.match(compiler, /stagedLayout = splitTabLayoutWithTab\(/)
  assert.match(compiler, /type: 'splitTabs'/)
  assert.match(compiler, /layoutJson: JSON\.stringify\(stagedLayout\)/)
  assert.ok(
    compiler.indexOf('stagedLayout = splitTabLayoutWithTab(') <
      compiler.indexOf("type: 'splitTabs'"),
    'splitTabs must stage slot-major layout before emitting the native command',
  )
})

test('fork placements snap to split-block boundaries', () => {
  const source = readWorkspaceFile('electron-dev/src/electron/lib/renderer/web-contents/web-contents.ts')

  // The snap helper exists and refuses to land strictly inside a split block.
  assert.match(source, /function snapPlacementIndexToSplitBlockBoundary\(/)
  assert.match(source, /function splitBlockSlotIdByTabId\(/)

  const resolvePlacement = sliceBetween(
    source,
    'function resolvePlacementIndex(',
    'function snapMoveToIndexTarget(',
  )
  // index / {index} placements snap forward past the block end.
  const indexSnaps = resolvePlacement.match(/snapPlacementIndexToSplitBlockBoundary\(/g) ?? []
  assert.ok(indexSnaps.length >= 3, 'index, before, and after placements must all snap')
  // before-style placements snap back to the block start.
  assert.match(resolvePlacement, /snapPlacementIndexToSplitBlockBoundary\(refIndex, baseHandles, 'backward'\)/)
  assert.match(resolvePlacement, /snapPlacementIndexToSplitBlockBoundary\(refIndex \+ 1, baseHandles\)/)

  // Adoption indexes (tear-out drops, popup insertion) respect the same
  // boundary rule.
  const fromId = sliceBetween(source, '\n  fromId(', '\n  fromIds(')
  assert.match(fromId, /snapPlacementIndexToSplitBlockBoundary\(options\.index, currentWindowHandles\(\)\)/)
  const fromIds = sliceBetween(source, '\n  fromIds(', 'getAll(options')
  assert.match(fromIds, /snapPlacementIndexToSplitBlockBoundary\(index, currentWindowHandles\(\)\)/)
})

test('Cmd+Shift+[/] traversal steps over slots, one stop per split', () => {
  const source = readRepoFile('src/renderer/features/tabs/context/tabs-context.tsx')
  const traversal = sliceBetween(
    source,
    'const switchToAdjacentTab',
    "useBrowserShortcut('tabs.new'",
  )

  // Slot-based cycle over runtime.tabSlots, not the raw strip id walk.
  assert.match(traversal, /runtime\.tabSlots/)
  assert.match(traversal, /currentSlotIndex \+ direction \+ slotEntries\.length\) % slotEntries\.length/)
  // Re-enters a split on the pane the user last focused, falling back to the
  // first leaf.
  assert.match(traversal, /lastActiveTabIdBySlotIdRef\.current\.get\(nextEntry\.slot\.slotId\)/)
  assert.match(traversal, /\?\? nextEntry\.leaves\[0\]/)
  assert.match(traversal, /switchTab\(targetLeaf\.tabId, \{ focusedCellId: targetLeaf\.id \}\)/)
  // Active tab still resolves at invoke time from the committed ref so held
  // chords cannot re-target a stale tab.
  assert.match(traversal, /runtime\.getActiveTabId\(\) \?\? activeTabId/)
})

test('group-collapse adoption keeps split partners adjacent to their grouped anchor', () => {
  const source = readRepoFile('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
  const toggle = sliceBetween(
    source,
    'const toggleTabGroupCollapsed',
    'const setTabGroupPinned',
  )

  assert.match(toggle, /findSlotContainingTab\(tabSlots, missingTabId\)/)
  assert.match(
    toggle,
    /index: anchorGroupIndex !== undefined \? anchorGroupIndex \+ 1 : group\.tabIds\.length/,
  )
  // The old end-of-group bulk append (which tore split blocks apart) is gone.
  assert.doesNotMatch(toggle, /tabs: missingSplitTabIds,/)
})

test('post-split group sync trusts the native inherited group before issuing a JOIN', () => {
  const source = readRepoFile('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
  const sync = sliceBetween(
    source,
    'const addSplitPairToExistingGroup',
    'React.useEffect(() =>',
  )

  assert.match(sync, /nativeSnapshot\?: BrowserShellElectronWebContentsCurrentWindowSnapshot/)
  assert.match(sync, /missingNativeGroupTabIds = missingGroupTabIds\.filter/)
  assert.match(sync, /nativeSnapshot\?\.states\.find/)
  assert.match(sync, /tabs: missingNativeGroupTabIds/)
  assert.doesNotMatch(sync, /tabs: missingGroupTabIds/)
})

test('session restore normalizes legacy non-contiguous splits once per window', () => {
  const source = readRepoFile('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')

  const normalize = sliceBetween(
    source,
    'function normalizeRestoredSplitBlockOrder(',
    'function summarizeTabSlotsForFlickerDebug(',
  )
  // Once-per-window guard.
  assert.match(normalize, /if \(didNormalizeRef\.current\) return/)
  // No-ops for flat windows and layouts that do not cover the strip.
  assert.match(normalize, /visibleTabIds\(slot\.root\)\.length > 1/)
  assert.match(normalize, /flattenedTabIds\.length !== handles\.length\) return/)
  // The flatten is the slot-major layout order applied through the manager.
  assert.match(normalize, /manager\.reorder\(orderedHandles\)/)

  // Both restoreWindowSession adoption paths run the normalization.
  const calls = source.match(/normalizeRestoredSplitBlockOrder\(\n\s+manager,/g) ?? []
  assert.equal(calls.length, 2, 'both restore paths must normalize the restored order')
})
