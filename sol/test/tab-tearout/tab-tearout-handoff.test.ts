import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

function readRuntimeSource(): string {
  const repoRoot = resolve(import.meta.dirname, '../..')
  return readFileSync(
    resolve(repoRoot, 'src/renderer/features/tabs/hooks/use-contentview-runtime.ts'),
    'utf8',
  )
}

function readMainTearOutSource(): string {
  const repoRoot = resolve(import.meta.dirname, '../..')
  return readFileSync(
    resolve(repoRoot, 'src/main/features/tabs/tab-tearout.ts'),
    'utf8',
  )
}

function sliceBetween(source: string, startMarker: string, endMarker: string): string {
  const start = source.indexOf(startMarker)
  assert.notEqual(start, -1, `missing start marker: ${startMarker}`)
  const end = source.indexOf(endMarker, start)
  assert.notEqual(end, -1, `missing end marker: ${endMarker}`)
  return source.slice(start, end)
}

test('single-tab tear-out target adoption delegates to the native current-window transaction', () => {
  const runtimeSource = readRuntimeSource()
  const adoptionSource = sliceBetween(
    runtimeSource,
    'if (!pending.tab) {',
    'await window.browserShell.markTabTearOutTargetAdopted',
  )

  assert.match(adoptionSource, /getWebContentsNamespace\(\)\.adoptTabsIntoCurrentWindow\(/)
  assert.match(adoptionSource, /pending\.tab\.webContentsId/)
  assert.match(adoptionSource, /index: pending\.insertionIndex/)
  assert.match(adoptionSource, /runtime\.adopt-pending-tearout-tab/)
  assert.match(
    adoptionSource,
    /adoptNativeTearOutWindowSnapshot\(\s*result\.snapshot,\s*result\.acceptedLayoutRevision,\s*'tearout-adopt-tab',\s*result\.handles,/,
  )
  assert.doesNotMatch(runtimeSource, /adoptPendingTearOutTab/)
  assert.doesNotMatch(adoptionSource, /tabSlotsFromTabIds\(adoption\.orderedTabIds/)
  assert.doesNotMatch(adoptionSource, /manager\.move\(adopted/)
})

test('new-window single-tab tear-out clears prewarmed target tabs only after validating native adoption', () => {
  const runtimeSource = readRuntimeSource()
  const captureSource = sliceBetween(
    runtimeSource,
    'if (!pending.tab) {',
    'const result = getWebContentsNamespace().adoptTabsIntoCurrentWindow',
  )
  const adoptionSource = sliceBetween(
    runtimeSource,
    'if (!pending.tab) {',
    'adoptNativeTearOutWindowSnapshot(',
  )

  assert.match(captureSource, /const prewarmedTargetHandles = pending\.insertionIndex === undefined/)
  assert.match(captureSource, /\[\.\.\.manager\.list\(\)\]/)
  assert.doesNotMatch(captureSource, /manager\.close\(handle\)/)
  assert.match(
    adoptionSource,
    /if \(!adoptedTab \|\| adoptedTab\.isDestroyed\)[\s\S]*?for \(const handle of prewarmedTargetHandles\)[\s\S]*?manager\.close\(handle\)/,
  )
})

test('single-tab tear-out mirrors active tab, pinned tabs, and split layout from the native snapshot', () => {
  const runtimeSource = readRuntimeSource()
  const snapshotSource = sliceBetween(
    runtimeSource,
    'const adoptNativeTearOutWindowSnapshot = React.useCallback',
    'const consumePendingTearOutAdoption = React.useCallback',
  )

  assert.match(snapshotSource, /manager\.adopt\(handle\)/)
  assert.match(snapshotSource, /manager\.syncLocalOrderFromSnapshotIds\(snapshot\.ids, snapshotHandles\)/)
  assert.match(
    snapshotSource,
    /activeTabIdFromNativeSnapshot\(\s*snapshot,\s*getFocusedLeaf\(tabSlotsRef\.current\)\?\.tabId \?\? null,\s*\)/,
  )
  assert.match(snapshotSource, /pinnedTabIdsFromNativeSnapshot\(snapshot\)/)
  assert.match(snapshotSource, /acceptedNativeLayoutRevisionRef\.current = Math\.max/)
  assert.match(snapshotSource, /acceptedLayoutRevision/)
  assert.match(snapshotSource, /snapshot\.layoutRevision/)
  assert.match(snapshotSource, /cloneTabSlotsState\(snapshot\.layout as TabSlotsState\)/)
  assert.match(snapshotSource, /setActiveTabSlot\(nextLayoutBase, nextActiveTabId\)/)
  assert.match(snapshotSource, /syncNativeHighlight: false/)
  assert.match(snapshotSource, /buildTabGroupsFromNativeSnapshots\(nativeSnapshots, snapshot\.groups, prev\)/)
  assert.match(snapshotSource, /mergeNativeAndProductTabGroups\(prev, nativeNext, snapshot\.ids\)/)
})

test('external pending adoption reveals a hidden standalone window only after renderer adoption', () => {
  const tearOutSource = readMainTearOutSource()
  const adoptedHandlerSource = sliceBetween(
    tearOutSource,
    'ipcMain.handle(TEAROUT_TARGET_ADOPTED_CHANNEL',
    'ipcMain.handle(TEAROUT_CONSUME_PENDING_CHANNEL',
  )

  assert.match(adoptedHandlerSource, /request\.previewSessionId\.startsWith\('external:'\)/)
  assert.match(adoptedHandlerSource, /BrowserWindow\.fromWebContents\(event\.sender\)/)
  assert.match(adoptedHandlerSource, /!targetWindow\.isVisible\(\)/)
  assert.match(adoptedHandlerSource, /targetWindow\.show\(\)/)
})

test('contentview runtime uses the handoff path instead of the old disabled cancel fallback', () => {
  const runtimeSource = readRuntimeSource()
  const commitSource = sliceBetween(
    runtimeSource,
    'const commitTabTearOut = React.useCallback',
    'const beginTabGroupTearOutPreview',
  )

  assert.match(commitSource, /manager\.removeWithoutDestroy\(wc\)/)
  assert.match(commitSource, /window\.browserShell\.commitTabTearOut\(\{/)
  assert.match(commitSource, /tab: tabSnapshot/)
  assert.doesNotMatch(commitSource, /cancelTabTearOutPreview/)
  assert.doesNotMatch(commitSource, /tab tear-out commit is disabled/)
})

test('group tear-out target adoption moves native groups instead of reopening tabs', () => {
  const runtimeSource = readRuntimeSource()
  const groupSource = sliceBetween(
    runtimeSource,
    'if (pending.group) {',
    'if (!pending.tab) {',
  )

  assert.match(groupSource, /moveTabGroupToCurrentWindow\(nativeGroupId/)
  assert.match(groupSource, /runtime\.adopt-pending-native-group/)
  assert.match(groupSource, /adoptTabsIntoCurrentWindow\(\s*pendingGroupWebContentsIds/)
  assert.match(groupSource, /runtime\.adopt-pending-group-tabs/)
  assert.match(groupSource, /adoptNativeTearOutWindowSnapshot\(/)
  assert.match(groupSource, /'tearout-adopt-group'/)
  assert.doesNotMatch(groupSource, /manager\.open\(/)
  assert.doesNotMatch(groupSource, /initialObservedState/)
})

test('group tear-out new-window adoption clears target tabs only after validating native adoption', () => {
  const runtimeSource = readRuntimeSource()
  const captureSource = sliceBetween(
    runtimeSource,
    'if (pending.group) {',
    'const targetIndex = Math.max',
  )
  const groupSource = sliceBetween(
    runtimeSource,
    'if (pending.group) {',
    'if (!pending.tab) {',
  )

  assert.match(captureSource, /const prewarmedTargetHandles = pending\.insertionIndex === undefined/)
  assert.match(captureSource, /\[\.\.\.manager\.list\(\)\]/)
  assert.doesNotMatch(captureSource, /manager\.close\(handle\)/)
  assert.match(
    groupSource,
    /for \(const handle of prewarmedTargetHandles\) \{\s*if \(handle\.isDestroyed \|\| pendingGroupWebContentsIds\.includes\(handle\.id\)\) continue\s*manager\.close\(handle\)/,
  )
})

test('group tear-out source cleanup detaches live handles for native target adoption', () => {
  const runtimeSource = readRuntimeSource()
  const detachSource = sliceBetween(
    runtimeSource,
    'const detachGroupAfterTearOutCommit = React.useCallback',
    'const commitTabGroupTearOut = React.useCallback',
  )
  const commitSource = sliceBetween(
    runtimeSource,
    'const commitTabGroupTearOut = React.useCallback',
    'const toggleDevTools = React.useCallback',
  )

  assert.match(detachSource, /manager\.removeWithoutDestroy\(handle\)/)
  assert.match(detachSource, /removeTabFromSlots\(next, tabId\)/)
  assert.doesNotMatch(detachSource, /manager\.close\(handle\)/)
  assert.doesNotMatch(detachSource, /window\.close\(\)/)
  assert.match(commitSource, /const closeSourceWindow = remainingTabCount === 0/)
  assert.match(commitSource, /tearOutSourceClosePendingRef\.current = true/)
  assert.match(commitSource, /closeSourceWindow,/)
})
