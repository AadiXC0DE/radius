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
    /if \(allTabs\.length <= 1\) \{(?<body>[\s\S]*?)\n\s*\}\n\n\s*const index = allTabs\.findIndex/,
  )?.groups?.body

  assert.ok(lastTabCloseBranch, 'expected closeTab to have an explicit last-tab branch')
  const replacementTabBranch = lastTabCloseBranch.match(
    /const recentlyClosedRequest = isPrintPreviewUrl\(onlyTab\.url\)(?<body>[\s\S]*)$/,
  )?.groups?.body

  assert.ok(replacementTabBranch, 'expected last-tab replacement branch after closeWindowOnLastTab guard')
  assert.match(replacementTabBranch, /const closeResult = await requestNativeClose\(onlyTab\)/)
  assert.match(replacementTabBranch, /if \(!closeResult\) return false/)
  assert.match(replacementTabBranch, /const existingReplacement = manager\.list\(\)\[0\] \?\? null/)
  assert.match(replacementTabBranch, /const replacementTabId = existingReplacement\?\.id \?\? await createTab\(undefined, true\)/)
  assert.match(replacementTabBranch, /setActiveTabId\(replacementTabId\)/)
  assert.match(replacementTabBranch, /autoLastTabReplacementIdRef\.current = replacementTabId/)
  assert.match(replacementTabBranch, /tabSlotsFromTabIds\(\n\s+manager\.list\(\)\.map\(\(handle\) => handle\.id\),\n\s+replacementTabId,\n\s+removeTabFromSlots\(tabSlotsRef\.current, tabId\)\.state,/)
  assert.match(replacementTabBranch, /syncTabs\(\{\}, replacementTabId\)/)
  assert.doesNotMatch(replacementTabBranch, /manager\.close\(onlyTab\)/)
  assert.doesNotMatch(replacementTabBranch, /window\.close\(\)/)
})

test('closing the untouched auto-opened last-tab replacement closes the window', async () => {
  const source = await readRuntimeSource()
  const lastTabCloseBranch = source.match(
    /if \(allTabs\.length <= 1\) \{(?<body>[\s\S]*?)\n\s*\}\n\n\s*const index = allTabs\.findIndex/,
  )?.groups?.body

  assert.ok(lastTabCloseBranch, 'expected closeTab to have an explicit last-tab branch')
  const autoReplacementCloseBranch = lastTabCloseBranch.match(
    /const shouldCloseWindowForAutoReplacement = autoLastTabReplacementIdRef\.current === tabId(?<body>[\s\S]*?)\n\s*if \(closeWindowOnLastTab\)/,
  )?.groups?.body

  assert.ok(autoReplacementCloseBranch, 'expected auto replacement close branch before generic last-tab handling')
  assert.match(autoReplacementCloseBranch, /if \(shouldCloseWindowForAutoReplacement\) \{/)
  assert.match(autoReplacementCloseBranch, /lastTabWindowCloseInFlightRef\.current = true/)
  assert.match(autoReplacementCloseBranch, /const closeResult = await requestNativeClose\(onlyTab\)/)
  assert.match(autoReplacementCloseBranch, /if \(!closeResult\) \{\s+lastTabWindowCloseInFlightRef\.current = false\s+return false\s+\}/)
  assert.match(autoReplacementCloseBranch, /autoLastTabReplacementIdRef\.current = null/)
  assert.match(autoReplacementCloseBranch, /adoptNativeCloseSnapshot\(closeResult, \{\s+activeTabId: null,\s+reason: 'close-auto-last-tab-window',\s+\}\)/)
  assert.match(autoReplacementCloseBranch, /window\.close\(\)/)
  assert.doesNotMatch(autoReplacementCloseBranch, /const replacementTabId = .*createTab/)
})

test('auto-opened last-tab replacement marker clears once the tab is used', async () => {
  const source = await readRuntimeSource()

  assert.match(source, /clearAutoLastTabReplacement\('active-tab-open-url', activeWebContents\.id\)/)
  assert.match(source, /clearAutoLastTabReplacement\('tab-address-load', wc\.id\)/)
  assert.match(source, /clearAutoLastTabReplacement\('tab-address-replace', wc\.id\)/)
  assert.match(source, /clearAutoLastTabReplacement\('tab-created'\)/)
  assert.match(source, /clearAutoLastTabReplacement\('split-tab-created'\)/)
  assert.match(source, /clearAutoLastTabReplacement\('tab-duplicated'\)/)
  assert.match(source, /clearAutoLastTabReplacement\('tab-count-increased', replacementTabId\)/)
  assert.match(source, /if \(!currentUrl \|\| currentUrl === 'about:blank' \|\| currentUrl === 'about:srcdoc'\) return/)
  assert.match(source, /clearAutoLastTabReplacement\('replacement-tab-navigated', replacementTabId\)/)
})

test('native zero-tab reconciliation creates a replacement tab unless closeTab already owns it or the window is closing', async () => {
  const source = await readRuntimeSource()
  const zeroTabReconcileBranch = source.match(
    /if \(reconciledIds\.length === 0 && beforeHandles\.length > 0\) \{(?<body>[\s\S]*?)\n\s*\}\n\n\s*if \(snapshotStatesById\.size > 0\)/,
  )?.groups?.body

  assert.ok(zeroTabReconcileBranch, 'expected reconciliation to handle a zero-tab native snapshot')
  assert.match(zeroTabReconcileBranch, /const intentionalLastTabCloseInFlight = beforeHandles\.some\(\(handle\) =>\n\s+closingTabIdsRef\.current\.has\(handle\.id\),\n\s+\)/)
  assert.match(zeroTabReconcileBranch, /const closeTabOwnedLastTabReplacementInFlight = lastTabReplacementOwnerRef\.current !== null/)
  assert.match(zeroTabReconcileBranch, /const closeWindowAfterLastTabInFlight = lastTabWindowCloseInFlightRef\.current/)
  assert.match(zeroTabReconcileBranch, /intentionalLastTabCloseInFlight \|\|\n\s+closeTabOwnedLastTabReplacementInFlight \|\|\n\s+closeWindowAfterLastTabInFlight/)
  assert.match(zeroTabReconcileBranch, /const replacement = manager\.open\(resolveInternalPageAlias\(initialUrl\)\)/)
  assert.match(zeroTabReconcileBranch, /setActiveTabId\(replacement\.id\)/)
  assert.match(zeroTabReconcileBranch, /syncTabs\(\{\}, replacement\.id\)/)
  assert.doesNotMatch(zeroTabReconcileBranch, /window\.close\(\)/)

  const guardIndex = zeroTabReconcileBranch.indexOf('intentionalLastTabCloseInFlight')
  const ownerGuardIndex = zeroTabReconcileBranch.indexOf('closeTabOwnedLastTabReplacementInFlight')
  const windowCloseGuardIndex = zeroTabReconcileBranch.indexOf('closeWindowAfterLastTabInFlight')
  const replacementIndex = zeroTabReconcileBranch.indexOf('const replacement = manager.open')
  assert.ok(
    guardIndex >= 0 &&
      ownerGuardIndex > guardIndex &&
      windowCloseGuardIndex > ownerGuardIndex &&
      replacementIndex > windowCloseGuardIndex,
    'expected close-owned and window-closing guards to run before native reconciliation creates another tab',
  )
})

test('closing the active tab carries the intended successor into the native close request', async () => {
  const source = await readRuntimeSource()

  assert.match(
    source,
    /requestNativeClose\(wc, nextActiveTabId\)/,
    'expected active close to hand the successor to native so the close commits it atomically',
  )
  assert.match(
    source,
    /const currentActiveTabId = activeTabIdRef\.current/,
    'expected native reconciliation to use the latest active ref instead of a stale React state closure',
  )
})

test('active tab creation commits the active tab ref before syncing tab snapshots', async () => {
  const source = await readRuntimeSource()
  const createTabIndex = source.indexOf('const createTab = React.useCallback')
  const nativeCreateIndex = source.indexOf('const wc = manager.open(nativeLoadTarget', createTabIndex)
  const activeRefCommitIndex = source.indexOf('activeTabIdRef.current = wc.id', createTabIndex)
  const syncIndex = source.indexOf('syncTabs({}, activate ? wc.id : undefined)', createTabIndex)

  assert.ok(createTabIndex >= 0, 'expected createTab to be implemented in the runtime hook')
  assert.ok(nativeCreateIndex >= 0, 'expected createTab to use native manager.open')
  assert.ok(activeRefCommitIndex > nativeCreateIndex, 'expected active create to commit the active tab ref')
  assert.ok(syncIndex > activeRefCommitIndex, 'expected syncTabs to see the committed active tab ref')
})

test('deleting the final tab group asks native close before closing the window', async () => {
  const source = await readRuntimeSource()
  const deleteGroupBody = source.match(
    /const deleteTabGroup = React\.useCallback\(async \(groupId: string\) => \{(?<body>[\s\S]*?)\n\s*\}, \[\n\s*activeTabId,/,
  )?.groups?.body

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
