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
  assert.match(replacementTabBranch, /const closed = await requestNativeClose\(onlyTab\)/)
  assert.match(replacementTabBranch, /if \(!closed\) return false/)
  assert.match(replacementTabBranch, /const existingReplacement = manager\.list\(\)\[0\] \?\? null/)
  assert.match(replacementTabBranch, /const replacementTabId = existingReplacement\?\.id \?\? await createTab\(undefined, true\)/)
  assert.match(replacementTabBranch, /markPendingActiveTabIntent\(replacementTabId\)/)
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
  assert.match(autoReplacementCloseBranch, /const closed = await requestNativeClose\(onlyTab\)/)
  assert.match(autoReplacementCloseBranch, /if \(!closed\) \{\s+lastTabWindowCloseInFlightRef\.current = false\s+return false\s+\}/)
  assert.match(autoReplacementCloseBranch, /autoLastTabReplacementIdRef\.current = null/)
  assert.match(autoReplacementCloseBranch, /syncTabs\(\{\}, null\)/)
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
    /if \(reconciledIds\.length === 0 && beforeHandles\.length > 0\) \{(?<body>[\s\S]*?)\n\s*\}\n\n\s*const highlightedId =/,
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

test('closing the active tab publishes the intended successor before native close teardown', async () => {
  const source = await readRuntimeSource()
  const pendingIntentIndex = source.indexOf('markPendingActiveTabIntent(nextActiveTabId)')
  const nativeCloseIndex = source.indexOf('const closed = await requestNativeClose(wc)', pendingIntentIndex)

  assert.ok(pendingIntentIndex >= 0, 'expected active close to store a pending successor')
  assert.ok(
    nativeCloseIndex > pendingIntentIndex,
    'expected pending successor to be visible before native close can emit destroyed/current-window events',
  )
  assert.match(
    source,
    /targetActiveTabIdForPendingIntent\(\n\s+pendingActiveTabIntentRef\.current,\n\s+handleIds,\n\s+syncStartedAtMs,/,
  )
  assert.match(
    source,
    /targetActiveTabIdForPendingIntent\(\n\s+pendingActiveTabIntentRef\.current,\n\s+reconciledIds,\n\s+nowMs,/,
  )
  assert.match(
    source,
    /const currentActiveTabId = activeTabIdRef\.current/,
    'expected native reconciliation to use the latest active ref instead of a stale React state closure',
  )
})

test('active tab creation publishes pending active intent before syncing tab snapshots', async () => {
  const source = await readRuntimeSource()
  const createTabIndex = source.indexOf('const createTab = React.useCallback')
  const nativeCreateIndex = source.indexOf('const wc = manager.open(loadTarget', createTabIndex)
  const pendingIntentIndex = source.indexOf('markPendingActiveTabIntent(wc.id)', createTabIndex)
  const syncIndex = source.indexOf('syncTabs({}, activate ? wc.id : undefined)', createTabIndex)

  assert.ok(createTabIndex >= 0, 'expected createTab to be implemented in the runtime hook')
  assert.ok(nativeCreateIndex >= 0, 'expected createTab to use native manager.open')
  assert.ok(pendingIntentIndex > nativeCreateIndex, 'expected active create to publish the new active tab intent')
  assert.ok(syncIndex > pendingIntentIndex, 'expected syncTabs to see the pending active tab intent')
})

test('pending active intent survives until native highlighted state is normalized', async () => {
  const source = await readRuntimeSource()

  assert.match(
    source,
    /const PENDING_ACTIVE_TAB_INTENT_MS =\n\s+ACTIVE_SWITCH_NATIVE_HIGHLIGHT_QUIET_MS \+ BACKGROUND_MANAGER_SNAPSHOT_SYNC_MS/,
    'expected pending active intent to outlive the delayed native highlighted cleanup',
  )
  assert.match(
    source,
    /expiresAtMs: nowMs \+ PENDING_ACTIVE_TAB_INTENT_MS/,
    'expected pending active intent expiration to use the native-highlight-safe window',
  )
  assert.match(
    source,
    /schedulePostInteractionNativeHighlightSync\('pending-active-tab-intent-native-highlight-idle'\)/,
    'expected active intents to schedule native highlighted-tab normalization',
  )
})

test('native reconciliation defers stale snapshots that omit a fresh pending active tab', async () => {
  const source = await readRuntimeSource()
  const reconcileBody = source.match(
    /const reconcileNativeWindowHandles = React\.useCallback\(\(webContentsIds\?: readonly number\[\]\) => \{(?<body>[\s\S]*?)\n\s*\}, \[enabled,/,
  )?.groups?.body

  assert.ok(reconcileBody, 'expected native window reconciliation callback')
  assert.match(
    reconcileBody,
    /targetActiveTabIdForPendingIntent\(\n\s+pendingActiveTabIntentRef\.current,\n\s+beforeIds,\n\s+nowMs,/,
    'expected stale-snapshot guard to evaluate the pending tab against the pre-reconcile local ids',
  )
  assert.match(
    reconcileBody,
    /webContentsIds !== undefined &&\n\s+pendingActiveTargetIdBeforeReconcile !== null &&\n\s+!nativeIds\.has\(pendingActiveTargetIdBeforeReconcile\)/,
    'expected native event-id snapshots that omit the pending target to be treated as stale',
  )

  const deferIndex = reconcileBody.indexOf('reconcileNativeWindowHandles.defer-stale-pending-active-target')
  const removalIndex = reconcileBody.indexOf('for (const handle of beforeHandles)')
  assert.ok(deferIndex >= 0, 'expected stale pending target snapshots to be logged and deferred')
  assert.ok(
    deferIndex < removalIndex,
    'expected stale pending target snapshots to be deferred before local handles are removed',
  )
})

test('deleting the final tab group asks native close before closing the window', async () => {
  const source = await readRuntimeSource()
  const deleteGroupBody = source.match(
    /const deleteTabGroup = React\.useCallback\(async \(groupId: string\) => \{(?<body>[\s\S]*?)\n\s*\}, \[\n\s*activeTabId,/,
  )?.groups?.body

  assert.ok(deleteGroupBody, 'expected deleteTabGroup to be implemented in the runtime hook')
  const nativeCloseIndex = deleteGroupBody.indexOf('const closed = await manager.requestClose(handle)')
  const windowCloseIndex = deleteGroupBody.indexOf('window.close()')

  assert.ok(nativeCloseIndex >= 0, 'expected group deletion to request native close for each tab')
  assert.ok(windowCloseIndex > nativeCloseIndex, 'expected window close only after native close requests')
  assert.match(deleteGroupBody, /if \(nextActiveTabId === null\) \{\s*syncTabs\(\{\}, null\)\s*window\.close\(\)\s*return\s*\}/)
})
