import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const runtimePath = resolve(
  import.meta.dirname,
  '../../src/renderer/features/tabs/hooks/use-contentview-runtime.ts',
)

async function readRuntimeSource(): Promise<string> {
  return readFile(runtimePath, 'utf8')
}

test('closing the last tab opens a replacement new tab instead of closing the window', async () => {
  const source = await readRuntimeSource()
  const lastTabCloseBranch = source.match(
    /if \(orderedTabIdsBeforeClose\.length <= 1\) \{(?<body>[\s\S]*?)\n\s*\}\n\n\s*const index = orderedTabIdsBeforeClose\.indexOf/,
  )?.groups?.body

  assert.ok(lastTabCloseBranch, 'expected closeTab to have an explicit last-tab branch')
  const replacementTabBranch = lastTabCloseBranch.match(
    /const recentlyClosedRequest = isPrintPreviewUrl\(onlyTab\.url\)(?<body>[\s\S]*)$/,
  )?.groups?.body

  assert.ok(replacementTabBranch, 'expected last-tab replacement branch after closeWindowOnLastTab guard')
  assert.match(replacementTabBranch, /const closeOutcome = await workspaceModel\.closeActiveTab\(\{/)
  assert.match(replacementTabBranch, /closeWindowOnLastTab,/)
  assert.match(replacementTabBranch, /workspaceSnapshot: closeOutcome\.snapshot/)
  assert.match(replacementTabBranch, /const existingReplacement = manager\.list\(\)\[0\] \?\? null/)
  assert.match(replacementTabBranch, /createOrAdoptActiveTab\(undefined, \{ source: 'last-tab-replacement' \}\)/)
  assert.match(replacementTabBranch, /workspaceModel\.markAutoLastTabReplacement\(replacementTabId\)/)
  assert.doesNotMatch(replacementTabBranch, /requestNativeClose/)
  assert.doesNotMatch(replacementTabBranch, /autoLastTabReplacementIdRef/)
})

test('closing the untouched auto-opened last-tab replacement closes the window', async () => {
  const model = await readFile(
    resolve(import.meta.dirname, '../../src/renderer/features/tabs/workspace/tab-workspace-model.ts'),
    'utf8',
  )
  assert.match(model, /this\.untouchedAutoReplacementTabId === activeTabId/)
  assert.match(model, /\? 'close-window'\s+: 'replace'/)
  assert.match(model, /this\.clearAutoLastTabReplacement\(activeTabId\)/)
})

test('auto-opened last-tab replacement marker clears once the tab is used', async () => {
  const source = await readRuntimeSource()

  assert.match(source, /clearAutoLastTabReplacement\('active-tab-open-url', activeWebContents\.id\)/)
  assert.match(source, /clearAutoLastTabReplacement\('tab-address-load', wc\.id\)/)
  assert.match(source, /clearAutoLastTabReplacement\('tab-address-replace', wc\.id\)/)
  assert.match(source, /clearAutoLastTabReplacement\('tab-created'\)/)
  assert.match(source, /clearAutoLastTabReplacement\('split-tab-created'\)/)
  assert.match(source, /clearAutoLastTabReplacement\('tab-duplicated'\)/)
  assert.match(source, /workspaceModel\.clearAutoLastTabReplacement\(tabId\)/)
  assert.doesNotMatch(source, /autoLastTabReplacementIdRef/)
})

test('native zero-tab reconciliation never creates a replacement tab', async () => {
  const source = await readRuntimeSource()
  const reconcile = source.slice(
    source.indexOf('const reconcileNativeWindowHandles = React.useCallback'),
    source.indexOf('foldCommittedNativeSnapshotRef.current =', source.indexOf('const reconcileNativeWindowHandles = React.useCallback')),
  )
  assert.doesNotMatch(reconcile, /manager\.open\(/)
  assert.doesNotMatch(reconcile, /opened-zero-tab-replacement/)
  assert.doesNotMatch(source, /lastTabReplacementOwnerRef|lastTabWindowCloseInFlightRef/)
})

test('closing the active tab carries the intended successor into the native close request', async () => {
  const source = await readRuntimeSource()
  const workspaceModel = await readFile(
    resolve(import.meta.dirname, '../../src/renderer/features/tabs/workspace/tab-workspace-model.ts'),
    'utf8',
  )

  assert.match(
    source,
    /workspaceModel\.closeTabs\(\[tabId\]/,
    'expected active close to hand the successor to native so the close commits it atomically',
  )
  assert.match(
    workspaceModel,
    /const plannedSuccessorTabId = successorAfterClosingTabs\(before, requestedTabIdSet\)/,
    'expected the workspace model to choose the successor from its latest committed snapshot',
  )
  assert.match(
    workspaceModel,
    /nextActiveTabId: plannedSuccessorTabId/,
    'expected the workspace command to pass the successor into the atomic native close',
  )
})

test('active tab creation commits the active tab ref before syncing tab snapshots', async () => {
  const source = await readRuntimeSource()
  const createTabIndex = source.indexOf('const createTab = React.useCallback')
  const nativeCreateIndex = source.indexOf('const wc = manager.open(nativeLoadTarget', createTabIndex)
  const activeRefCommitIndex = source.indexOf('activeTabIdRef.current = wc.id', createTabIndex)
  const syncIndex = source.indexOf('refreshTabPresentation({}, activate ? wc.id : undefined)', createTabIndex)

  assert.ok(createTabIndex >= 0, 'expected createTab to be implemented in the runtime hook')
  assert.ok(nativeCreateIndex >= 0, 'expected createTab to use native manager.open')
  assert.ok(activeRefCommitIndex > nativeCreateIndex, 'expected active create to commit the active tab ref')
  assert.ok(syncIndex > activeRefCommitIndex, 'expected refreshTabPresentation to see the committed active tab ref')
})

test('deleting the final tab group asks native close before closing the window', async () => {
  const source = await readRuntimeSource()
  const deleteGroupStart = source.indexOf(
    'const deleteTabGroup = React.useCallback(async (groupId: string) => {',
  )
  const deleteGroupEnd = source.indexOf(
    'const beginTabTearOutPreview = React.useCallback',
    deleteGroupStart,
  )
  const deleteGroupBody = deleteGroupStart >= 0 && deleteGroupEnd > deleteGroupStart
    ? source.slice(deleteGroupStart, deleteGroupEnd)
    : undefined

  assert.ok(deleteGroupBody, 'expected deleteTabGroup to be implemented in the runtime hook')
  const nativeCloseIndex = deleteGroupBody.indexOf('closeResult = await manager.requestCloseTabs(handlesToClose')
  const windowCloseIndex = deleteGroupBody.indexOf('window.close()')

  assert.ok(nativeCloseIndex >= 0, 'expected group deletion to request native close for group tabs')
  assert.ok(windowCloseIndex > nativeCloseIndex, 'expected window close only after native close requests')
  assert.match(
    deleteGroupBody,
    /if \(nextActiveTabId === null\) \{\s+adoptNativeCloseSnapshot\(closeResult, \{\s+activeTabId: null,\s+reason: 'delete-tab-group-close-window',\s+\}\)\s+window\.close\(\)\s+return\s+\}/,
  )
})
