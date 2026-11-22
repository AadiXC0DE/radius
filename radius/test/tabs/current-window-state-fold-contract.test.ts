import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { electronSourceTest as test } from '../helpers/electron-source'
import ts from 'typescript'

const repoRoot = resolve(import.meta.dirname, '../..')
const workspaceRoot = resolve(repoRoot, '..')
const electronSourceRoot = process.env.INSPECTOR_ELECTRON_SRC_ROOT

function readWorkspaceFile(path: string): string {
  const electronWorkspacePrefix = 'electron-dev/src/'
  if (electronSourceRoot && path.startsWith(electronWorkspacePrefix)) {
    return readFileSync(resolve(electronSourceRoot, path.slice(electronWorkspacePrefix.length)), 'utf8')
  }
  return readFileSync(resolve(workspaceRoot, path), 'utf8')
}

function sliceBetween(source: string, startMarker: string, endMarker: string): string {
  const start = source.indexOf(startMarker)
  assert.notEqual(start, -1, `missing start marker: ${startMarker}`)
  const end = source.indexOf(endMarker, start)
  assert.notEqual(end, -1, `missing end marker: ${endMarker}`)
  return source.slice(start, end)
}

function assertIncludes(source: string, needle: string, message?: string): void {
  assert.notEqual(source.indexOf(needle), -1, message ?? `missing source fragment: ${needle}`)
}

function assertNotIncludes(source: string, needle: string, message?: string): void {
  assert.equal(source.indexOf(needle), -1, message ?? `unexpected source fragment: ${needle}`)
}

function countMatches(source: string, pattern: RegExp): number {
  return source.match(pattern)?.length ?? 0
}

function assertOrder(source: string, needles: string[], context: string): void {
  let lastIndex = -1
  for (const needle of needles) {
    const index = source.indexOf(needle)
    assert.notEqual(index, -1, `${context}: missing source fragment: ${needle}`)
    assert.ok(index > lastIndex, `${context}: expected ${needle} after previous fragment`)
    lastIndex = index
  }
}

test('TabWorkspaceModel is the sole React structural authority', () => {
  const runtime = readWorkspaceFile(
    'radius/src/renderer/features/tabs/hooks/use-contentview-runtime.ts',
  )
  assertIncludes(runtime, 'const workspaceSnapshot = React.useSyncExternalStore(')
  assertIncludes(runtime, 'const activeTabId = workspaceSnapshot.activeTabId')
  assertIncludes(runtime, 'const tabSlots = workspaceSnapshot.splits')
  assertIncludes(runtime, 'const tabGroups = workspaceSnapshot.groups as TabGroup[]')
  assertNotIncludes(runtime, 'setActiveTabId')
  assertNotIncludes(runtime, 'setTabSlots')
  assertNotIncludes(runtime, 'setTabGroups')
  assert.doesNotMatch(runtime, /React\.useState<[^>]*(?:TabSlotsState|TabGroup)/)
  assert.doesNotMatch(
    runtime,
    /getLatest\(\)\.(?:groups|splits) !== (?:tabGroupsRef|tabSlotsRef)\.current/,
  )

  const activeCursor = sliceBetween(
    runtime,
    'const stageActiveTabCursor = React.useCallback',
    'const foldWorkspaceSplits = React.useCallback',
  )
  assertIncludes(activeCursor, 'activeTabIdRef.current =')
  assertNotIncludes(activeCursor, 'foldWorkspaceChange')
  assertNotIncludes(activeCursor, 'publishCoherent')

  const splitFold = sliceBetween(
    runtime,
    'const foldWorkspaceSplits = React.useCallback',
    'const foldWorkspaceGroups = React.useCallback',
  )
  assertIncludes(splitFold, 'const previous = workspaceModel.getLatest().splits')
  assertIncludes(splitFold, 'workspaceModel.foldWorkspaceChange(')

  const groupFold = sliceBetween(
    runtime,
    'const foldWorkspaceGroups = React.useCallback',
    'const pinnedTabIds = React.useMemo',
  )
  assertIncludes(groupFold, 'const previous = workspaceModel.getLatest().groups as TabGroup[]')
  assertIncludes(groupFold, 'workspaceModel.foldWorkspaceChange(')
})

test('native source seeds from explicit runtime readiness rather than legacy BrowserState', () => {
  const runtime = readWorkspaceFile(
    'radius/src/renderer/features/tabs/hooks/use-contentview-runtime.ts',
  )
  const sourceValue = sliceBetween(
    runtime,
    'const nativeBrowserShellTabsSourceValue:',
    'const nativeBrowserShellTabsSource =',
  )

  assertIncludes(sourceValue, 'tabs: []')
  assertIncludes(
    sourceValue,
    'ready: enabled && webContentsReady && workspaceSnapshot.displayTabIds.length > 0',
  )
  assertNotIncludes(sourceValue, 'renderedBrowser.tabs')
  assertNotIncludes(sourceValue, 'renderedBrowser.ready')
})

test('callback-style performTabTransaction compatibility surface is deleted', () => {
  const forkRenderer = readWorkspaceFile(
    'electron-dev/src/electron/lib/renderer/web-contents/web-contents.ts',
  )
  const radiusGlobals = readWorkspaceFile('radius/src/renderer/global.d.ts')
  const popupMock = readWorkspaceFile('radius/test/tabs/tab-manager-popups.test.ts')
  assertNotIncludes(forkRenderer, 'performTabTransaction')
  assertNotIncludes(radiusGlobals, 'performTabTransaction')
  assertNotIncludes(popupMock, 'performTabTransaction')
  assertIncludes(forkRenderer, 'applyTabTransaction(transaction: WebContentsTabTransaction)')
})

// Regression contract for the reorder favicon wipe: every native tab move
// emits a current-window event whose per-tab states are folded into live
// renderer handles when the event dedupes as an echo. The browser process is
// not authoritative for renderer-observed fields (favicons, loadProgress,
// devtools/viewport/page visibility), so neither layer may carry them:
// serializing placeholders (empty favicon list, fabricated progress) wiped
// real handle state on every reorder until the next favicon event.

test('fork echo-state fold only applies browser-authoritative fields', () => {
  const source = readWorkspaceFile('electron-dev/src/electron/lib/renderer/web-contents/web-contents.ts')

  const foldKeys = sliceBetween(
    source,
    'const CURRENT_WINDOW_EVENT_STATE_FOLD_KEYS',
    'function applyCurrentWindowEventStates(',
  )
  // Authoritative tab-strip fields keep flowing through echoes.
  for (const key of [
    'pinned',
    'highlighted',
    'groupId',
    'frozen',
    'discarded',
    'needsAttention',
    'autoDiscardable',
    'audible',
    'muted',
    'url',
    'title',
    'metadata',
  ]) {
    assert.match(foldKeys, new RegExp(`'${key}'`), `fold whitelist must include ${key}`)
  }
  // Renderer-observed fields must never be foldable from window events.
  for (const key of [
    'favicons',
    'favicon',
    'loadProgress',
    'devToolsOpened',
    'boundToViewport',
    'viewportVisible',
    'pageVisible',
    'lifecycleVisibility',
    'themeColor',
    'topEdgeColor',
  ]) {
    assert.doesNotMatch(foldKeys, new RegExp(`'${key}'`), `fold whitelist must exclude ${key}`)
  }

  const applyStates = sliceBetween(
    source,
    'function applyCurrentWindowEventStates(',
    'interface WebContentsTabStripSnapshot',
  )
  const validator = sliceBetween(
    source,
    'function validateCurrentWindowTabModelFromParts(',
    'function createCurrentWindowSnapshot(',
  )
  // The fold must go through the whitelist filter, not pass raw event states.
  assert.match(applyStates, /CURRENT_WINDOW_EVENT_STATE_FOLD_KEYS\.has\(key\)/)
  assert.match(applyStates, /_applyObservedStatePatch\(patch\)/)
  assert.doesNotMatch(applyStates, /_applyObservedStatePatch\(state\)/)
  assert.match(validator, /missing-highlighted-tab/)
  assert.doesNotMatch(validator, /multiple-highlighted-tabs/)

  const dispatch = sliceBetween(
    source,
    'function dispatchCurrentWindowWebContentsListeners(',
    'function makeCurrentWindowChangedDetails(',
  )
  assertOrder(
    dispatch,
    [
      'applyCurrentWindowEventStates(details.states);',
      'updateTabStripStore({',
      'for (const listener of [...currentWindowWebContentsListeners]) {',
    ],
    'current-window state fold precedes every public revision observer',
  )
})

test('browser tab-state serializer omits non-authoritative placeholder fields', () => {
  const source = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_service.cc',
  )
  const serializer = sliceBetween(
    source,
    'base::Value::Dict CurrentWindowTabStateToValue(',
    'std::string CurrentWindowTabStatesJson(',
  )

  // Placeholder values here fold into live handles on echoed window events
  // (reorders emit one per moved tab) and wipe real renderer state.
  for (const field of [
    'favicons',
    'loadProgress',
    'devToolsOpened',
    'boundToViewport',
    'viewportVisible',
    'pageVisible',
    'lifecycleVisibility',
  ]) {
    assert.doesNotMatch(
      serializer,
      new RegExp(`state\\.Set\\("${field}"`),
      `CurrentWindowTabStateToValue must not serialize ${field}`,
    )
  }

  // Fields the browser process is authoritative for stay in the payload.
  for (const field of ['id', 'pinned', 'highlighted', 'groupId', 'url', 'title', 'audible', 'muted']) {
    assert.match(
      serializer,
      new RegExp(`state\\.Set\\("${field}"`),
      `CurrentWindowTabStateToValue must keep ${field}`,
    )
  }
})

test('holder-keyed snapshots do not mix extension tab ids into opener relationships', () => {
  const service = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_service.cc',
  )
  const holder = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc',
  )
  const header = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.h',
  )
  const serializer = sliceBetween(
    service,
    'base::Value::Dict CurrentWindowTabStateToValue(',
    'std::string CurrentWindowTabStatesJson(',
  )
  const detailsBuilder = sliceBetween(
    holder,
    'WebContentsHolder::ExtensionTabDetails BuildExtensionTabDetailsForHolder(',
    'BuildExtensionTabDetailsForEmbedderOrder(',
  )

  assert.match(header, /int32_t opener_wc_id = -1;/)
  assert.match(detailsBuilder, /details\.opener_wc_id = ResolveOpenerWebContentsIdForHolder\(holder\)/)
  assert.match(detailsBuilder, /details\.opener_tab_id = ResolveOpenerExtensionTabIdForHolder\(holder\)/)
  assert.match(serializer, /state\.Set\("openerTabId", details\.opener_wc_id\)/)
  assert.doesNotMatch(serializer, /state\.Set\("openerTabId", details\.opener_tab_id\)/)
})

test('session persistence reads native navigation history outside the tab-switch hot path', () => {
  const persistence = readWorkspaceFile(
    'radius/src/renderer/features/tabs/runtime/renderer-tab-session-persistence-service.ts',
  )
  const save = sliceBetween(
    persistence,
    'private async saveCurrent(): Promise<boolean>',
    'private cancelScheduledSave(): void',
  )

  assert.match(save, /this\.dependencies\.getCurrentWindowSnapshot/)
  assert.match(save, /new Map\(nativeSnapshot\.handles\.map/)
  assert.match(save, /navigationHistorySnapshotForWebContents\(nativeHandle\)/)
  assertOrder(
    save,
    [
      'this.dependencies.getCurrentWindowSnapshot(',
      'navigationHistorySnapshotForWebContents(nativeHandle)',
      'projectNativeTabSessionSnapshot(',
    ],
    'persistence captures native history before projecting the saved session',
  )
})

test('native tab-strip observer coalesces current-window events through the centralized emitter', () => {
  const source = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/browser_window/electron_browser_window_interface.cc',
  )

  assert.match(
    source,
    /class ElectronBrowserWindowInterface : public BrowserWindowInterface,\s+public TabStripModelObserver/,
  )
  assertIncludes(source, 'tab_strip_model_->AddObserver(this)')
  assertIncludes(source, 'tab_strip_model_->RemoveObserver(this)')

  const schedule = sliceBetween(
    source,
    'void ElectronBrowserWindowInterface::ScheduleCurrentWindowModelObserverEmit()',
    'void ElectronBrowserWindowInterface::FlushCurrentWindowModelObserverEmit(',
  )
  assertIncludes(schedule, 'syncing_shadow_tab_strip_model_')
  assertIncludes(schedule, 'WebContentsServiceImpl::ScheduleCurrentWindowWebContentsChanged(embedder);')
  assertOrder(
    schedule,
    [
      'GetHolderEmbedderWebContents()',
      'WebContentsServiceImpl::ScheduleCurrentWindowWebContentsChanged(embedder);',
    ],
    'observer current-window schedule',
  )
  assert.doesNotMatch(schedule, /PostTask/)
  assert.doesNotMatch(schedule, /NotifyCurrentWindowWebContentsChanged/)

  const flush = sliceBetween(
    source,
    'void ElectronBrowserWindowInterface::FlushCurrentWindowModelObserverEmit(',
    'void ElectronBrowserWindowInterface::OnTabStripModelChanged(',
  )
  assertIncludes(flush, 'generation != current_window_model_observer_emit_generation_')
  assertOrder(
    flush,
    [
      'pending_current_window_model_observer_emit_ = false;',
      'GetHolderEmbedderWebContents()',
      'WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged(embedder);',
    ],
    'observer current-window flush',
  )

  const structuralChange = sliceBetween(
    source,
    'void ElectronBrowserWindowInterface::OnTabStripModelChanged(',
    'void ElectronBrowserWindowInterface::OnTabChangedAt(',
  )
  assertIncludes(structuralChange, 'ScheduleCurrentWindowModelObserverEmit();')

  const tabStateChange = sliceBetween(
    source,
    'void ElectronBrowserWindowInterface::OnTabChangedAt(',
    'void ElectronBrowserWindowInterface::OnTabPinnedStateChanged(',
  )
  assert.doesNotMatch(tabStateChange, /ScheduleCurrentWindowModelObserverEmit/)

  const pinnedChange = sliceBetween(
    source,
    'void ElectronBrowserWindowInterface::OnTabPinnedStateChanged(',
    'void ElectronBrowserWindowInterface::TabGroupedStateChanged(',
  )
  assertIncludes(pinnedChange, 'ScheduleCurrentWindowModelObserverEmit();')

  const groupMembershipChange = sliceBetween(
    source,
    'void ElectronBrowserWindowInterface::TabGroupedStateChanged(',
    'void ElectronBrowserWindowInterface::OnTabGroupChanged(',
  )
  assertIncludes(groupMembershipChange, 'ScheduleCurrentWindowModelObserverEmit();')

  const groupVisualChange = sliceBetween(
    source,
    'void ElectronBrowserWindowInterface::OnTabGroupChanged(',
    'void ElectronBrowserWindowInterface::OnTabStripModelDestroyed(',
  )
  assertIncludes(groupVisualChange, 'ScheduleCurrentWindowModelObserverEmit();')

  const destroyed = sliceBetween(
    source,
    'void ElectronBrowserWindowInterface::OnTabStripModelDestroyed(',
    '}  // namespace',
  )
  assertOrder(
    destroyed,
    ['pending_current_window_model_observer_emit_ = false;', '++current_window_model_observer_emit_generation_'],
    'observer destroy cancellation',
  )
})

test('current-window snapshot listeners receive each committed native revision once', () => {
  const renderer = readWorkspaceFile(
    'electron-dev/src/electron/lib/renderer/web-contents/web-contents.ts',
  )
  assertIncludes(renderer, 'let currentWindowLastEmittedSnapshotRevision = 0;')
  const emitSnapshot = sliceBetween(
    renderer,
    'function emitCurrentWindowSnapshot(',
    'function currentWindowDispatchStates(',
  )
  assertOrder(
    emitSnapshot,
    [
      'const snapshot = createCurrentWindowSnapshot(',
      'updateTabStripStoreFromSnapshot(snapshot);',
      'if (revision <= currentWindowLastEmittedSnapshotRevision) {',
      'return snapshot;',
      'currentWindowLastEmittedSnapshotRevision = revision;',
      'for (const listener of [...currentWindowSnapshotListeners]) {',
    ],
    'snapshot revision dispatch fence',
  )
  const queueState = sliceBetween(
    renderer,
    'function queueCurrentWindowStateForTransaction(',
    'function commitCurrentWindowOperation(',
  )
  assertOrder(
    queueState,
    [
      'currentWindowSnapshotRevision = Math.max(',
      'if (tabTransactionDepth <= 0) return;',
      'pendingCurrentWindowWebContentsChange = {',
    ],
    'native reply transaction fold',
  )
})

type SubscriptionSnapshot = { revision: number; activeTabId: number }

function createSnapshotSubscriptionHarness(initialRevision: number) {
  const renderer = readWorkspaceFile(
    'electron-dev/src/electron/lib/renderer/web-contents/web-contents.ts',
  )
  const method = sliceBetween(renderer,
    '  onCurrentWindowSnapshotChanged(',
    '  validateCurrentWindowTabModel(',
  )
  const listeners = new Set<(snapshot: SubscriptionSnapshot) => void>()
  let current = { revision: initialRevision, activeTabId: 1 }
  const code = ts.transpileModule(`const subscriptionApi = { ${method} };`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText
  // Execute the actual fork subscription method with controlled native events.
  const api = new Function('ensureEventSubscription', 'currentWindowSnapshotListeners',
    'createCurrentWindowSnapshot', `${code}\nreturn subscriptionApi;`)(
    () => {}, listeners, () => current,
  ) as { onCurrentWindowSnapshotChanged(callback: (snapshot: SubscriptionSnapshot) => void): () => void }
  return {
    subscribe: api.onCurrentWindowSnapshotChanged,
    setCurrent(revision: number) { current = { revision, activeTabId: revision } },
    emit(revision: number) {
      for (const listener of [...listeners]) listener({ revision, activeTabId: revision })
    },
    listeners,
  }
}

test('snapshot subscription suppresses queued echoes of its initial revision and older state', () => {
  const harness = createSnapshotSubscriptionHarness(4)
  const revisions: number[] = []
  harness.subscribe(snapshot => revisions.push(snapshot.revision))
  harness.emit(4)
  harness.emit(3)
  harness.emit(5)
  harness.emit(5)
  assert.deepEqual(revisions, [4, 5])
})

test('snapshot subscription fences are independent and unsubscribe removes only its listener', () => {
  const harness = createSnapshotSubscriptionHarness(1)
  const first: number[] = []
  const second: number[] = []
  const unsubscribe = harness.subscribe(snapshot => first.push(snapshot.revision))
  harness.setCurrent(2)
  harness.subscribe(snapshot => second.push(snapshot.revision))
  harness.emit(2)
  harness.emit(3)
  assert.deepEqual(first, [1, 2, 3])
  assert.deepEqual(second, [2, 3])
  unsubscribe()
  assert.equal(harness.listeners.size, 1)
  harness.emit(4)
  assert.deepEqual(first, [1, 2, 3])
  assert.deepEqual(second, [2, 3, 4])
})

test('snapshot subscription records a revision before a callback can reenter delivery', () => {
  const harness = createSnapshotSubscriptionHarness(1)
  const revisions: number[] = []
  let echoed = false
  harness.subscribe(snapshot => {
    revisions.push(snapshot.revision)
    if (snapshot.revision === 2 && !echoed) {
      echoed = true
      harness.emit(2)
    }
  })
  harness.emit(2)
  assert.deepEqual(revisions, [1, 2])
})

test('tab activation returns a minimal native acknowledgement and leaves full publication to observers', () => {
  const mojom = readWorkspaceFile(
    'electron-dev/src/electron/shell/common/api/electron_api_contents_view.mojom',
  )
  const service = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_service.cc',
  )
  const native = readWorkspaceFile(
    'electron-dev/src/electron/shell/renderer/api/electron_api_web_contents_native.cc',
  )
  const renderer = readWorkspaceFile(
    'electron-dev/src/electron/lib/renderer/web-contents/web-contents.ts',
  )
  const radiusRuntime = readWorkspaceFile(
    'radius/src/renderer/features/tabs/hooks/use-contentview-runtime.ts',
  )
  const browserPresentationStore = readWorkspaceFile(
    'radius/src/renderer/features/tabs/runtime/renderer-browser-presentation-store.ts',
  )

  const mojoActivation = sliceBetween(
    mojom,
    '[Sync] SetHighlighted(',
    '[Sync] SetFrozen(',
  )
  assertIncludes(mojoActivation, 'int32 active_wc_id')
  assertIncludes(mojoActivation, 'uint64 revision')
  assertIncludes(mojoActivation, 'uint64 layout_revision')
  assertNotIncludes(mojoActivation, 'array<int32> wc_ids')
  assertNotIncludes(mojoActivation, 'string tab_states_json')

  const serviceActivation = sliceBetween(
    service,
    'void WebContentsServiceImpl::SetHighlighted(',
    'void WebContentsServiceImpl::SetFrozen(',
  )
  assertIncludes(serviceActivation, 'WebContentsHolder::ActivateWithTabStripModel(wc_id)')
  assertIncludes(serviceActivation, 'Activation already scheduled the TabStripModelObserver publication.')
  assertIncludes(serviceActivation, '/*increment_revision=*/false')
  assertIncludes(serviceActivation, 'std::move(callback).Run(success, error, active_after, revision,')
  assertNotIncludes(serviceActivation, 'EmitCurrentWindowWebContentsChanged(')

  const nativeActivation = sliceBetween(
    native,
    'v8::Local<v8::Object> SetHighlighted_(',
    'bool SetFrozen_(',
  )
  assertIncludes(nativeActivation, 'dict.Set("activeTabId", active_wc_id);')
  assertNotIncludes(nativeActivation, 'dict.Set("ids"')
  assertNotIncludes(nativeActivation, 'dict.Set("tabStatesJson"')

  const rendererActivation = sliceBetween(
    renderer,
    '  activateTab(',
    '  materializeTab(',
  )
  assertIncludes(rendererActivation, 'const ack = getBinding().setHighlighted(wcId, true);')
  assertIncludes(rendererActivation, 'activeTabId,')
  assertIncludes(rendererActivation, 'acceptedRevision,')
  assertNotIncludes(rendererActivation, 'emitCurrentWindowStateSnapshot(')
  assertNotIncludes(rendererActivation, 'createCurrentWindowSnapshot(')

  const rendererMaterialize = sliceBetween(
    renderer,
    '  materializeTab(tab: WebContentsRef): WebContentsMaterializeTabResult {',
    '  onCurrentWindowSnapshotChanged(',
  )
  assertIncludes(rendererMaterialize, 'createCurrentWindowReplySnapshot(')
  assertIncludes(rendererMaterialize, 'updateTabStripStoreFromSnapshot(snapshot)')
  assertNotIncludes(rendererMaterialize, 'emitCurrentWindowStateSnapshot(')

  const switchTab = sliceBetween(
    radiusRuntime,
    'const switchTab = React.useCallback(',
    'const closeTab = React.useCallback(',
  )
  assertIncludes(switchTab, 'if (activation.activeTabId !== tabId)')
  assertIncludes(switchTab, 'noteAcceptedNativeTabRevision(activation.acceptedRevision)')
  assertNotIncludes(switchTab, 'pendingNativeActivationAckRef')
  assertNotIncludes(switchTab, 'foldNativeActivationAck')
  assertOrder(
    switchTab,
    [
      'const projectedBrowserState = browserStateWithProjectedActiveTab(',
      'browserPresentation.stage(projectedBrowserState)',
      'unstable_batchedUpdates(() => {',
      'browserPresentation.publishLatest()',
    ],
    'optimistic activation stages the compatibility projection before its explicit publish boundary',
  )
  assertIncludes(browserPresentationStore, 'latest: BrowserState')
  assertIncludes(browserPresentationStore, 'published: BrowserState')
  assert.match(
    switchTab,
    /unstable_batchedUpdates\(\(\) => \{\s*activeContentViewRegistry\.setActiveCellId\(nextLayout\.focusedCellId,\s*\{\s*deferNotificationUntilBound: true,\s*\}\)[\s\S]*?stageActiveTabCursor\(tabId\)[\s\S]*?foldWorkspaceSplits\(nextLayout\)/,
  )
  assertIncludes(switchTab, 'Native activation focuses the corresponding layout cell')
  assertNotIncludes(switchTab, 'setNativeTabLayoutSnapshot(')
  assertNotIncludes(switchTab, 'reconcileNativeWindowHandles(activation.snapshot.ids, activation.snapshot)')
  assertNotIncludes(switchTab, 'activation.snapshot.revision')

  const activeStateObserver = sliceBetween(
    radiusRuntime,
    'const unsubscribeState = activeWebContents.observeState((state) => {',
    'const loadAddress = React.useCallback(',
  )
  assertOrder(
    activeStateObserver,
    [
      'if (currentActiveTabId !== activeTabIdRef.current) {',
      "recordBenchmarkEvent('activeWebContents.observeState.staleSkipped'",
      'return',
      "const observedUrl = state.url || ''",
    ],
    'stale active-state observer fence',
  )
  assertOrder(
    activeStateObserver,
    [
      'const currentBrowser = browserPresentation.getLatest()',
      'if (!currentSummaryChanged && !currentTabChanged) {',
      "recordBenchmarkEvent('activeWebContents.observeState.unchangedSkipped'",
      'browserPresentation.publish((prev) =>',
    ],
    'unchanged active-state observer fence',
  )

  const currentWindowObserver = sliceBetween(
    radiusRuntime,
    'const handleNativeWindowChanged = (',
    'const prepareNativeWindowSnapshotReconcile = (',
  )
  assertIncludes(currentWindowObserver, "recordBenchmarkEvent('nativeWindowChanged.awaitingCompleteSnapshot'")
  assertNotIncludes(currentWindowObserver, 'adoptNativeNewTabShortcutAppend')
  assertNotIncludes(currentWindowObserver, 'setTabSlots(')
  assertNotIncludes(currentWindowObserver, 'setTabGroups(')
  assertNotIncludes(currentWindowObserver, 'setBrowser(')
  assertNotIncludes(currentWindowObserver, 'flushSync(')
  assertNotIncludes(currentWindowObserver, 'nativeWindowChanged.sameModelSkipped')
  assertNotIncludes(currentWindowObserver, 'advanceHighWater')
  assertNotIncludes(currentWindowObserver, 'reconcileNativeWindowHandles(')

  const snapshotObserver = sliceBetween(
    radiusRuntime,
    'const prepareNativeWindowSnapshotReconcile = (',
    'const activeWebContents = getActiveWebContents()',
  )
  const snapshotPolicy = readWorkspaceFile(
    'radius/src/renderer/features/tabs/runtime/renderer-native-tab-snapshot-policy.ts',
  )
  const handleReconciliation = readWorkspaceFile(
    'radius/src/renderer/features/tabs/runtime/renderer-native-tab-handle-reconciliation.ts',
  )
  assertIncludes(snapshotObserver, 'nativeTabWindowState.foldAcceptedSnapshot(snapshot, activeTabIdRef.current)')
  assertIncludes(snapshotObserver, 'const admission = nativeTabWindowState.classifySnapshot(')
  assertIncludes(snapshotPolicy, 'state.hasFoldedSnapshot ? state.foldedSnapshotRevision : 0')
  assertIncludes(snapshotPolicy, 'state.workspaceNativeRevision,')
  assertIncludes(snapshotPolicy, 'snapshot.revision <= context.pendingRevision')
  assertIncludes(snapshotObserver, "recordBenchmarkEvent('nativeWindowSnapshot.alreadyFoldedSkipped'")
  assertNotIncludes(snapshotObserver, 'acceptedIdsEcho')
  assertNotIncludes(snapshotObserver, 'radiusAuthoredConfirmation')
  assertIncludes(snapshotObserver, "if (disposition === 'fold-unchanged')")
  assertIncludes(snapshotPolicy, 'state.structuralComparison.matches &&')
  assertIncludes(snapshotPolicy, 'orderedIdsEqual(snapshot.ids, current.ids)')
  assertIncludes(snapshotPolicy, 'tabSlotsStateEqual(current.layout, projectedLayout)')
  assertIncludes(snapshotPolicy, 'JSON.stringify(current.groups) === JSON.stringify(projectedGroups)')
  assertIncludes(snapshotObserver, 'pinnedProjectionMatches')
  assertIncludes(snapshotObserver, 'activeContentViewCellMatches')
  assertIncludes(snapshotObserver, 'manager.foldNativeSnapshotStates(snapshot.states)')
  assertIncludes(snapshotObserver, "recordBenchmarkEvent('nativeWindowSnapshot.canonicalLifecycleFolded'")
  assertIncludes(snapshotObserver, "recordBenchmarkEvent('nativeWindowSnapshot.projectionUnchangedFolded'")
  const nativeWindowEventService = readWorkspaceFile(
    'radius/src/renderer/features/tabs/runtime/renderer-native-tab-window-event-service.ts',
  )
  assertIncludes(nativeWindowEventService, 'this.queueTask(() => {')
  assertIncludes(nativeWindowEventService, "recordBenchmarkDuration('nativeWindowSnapshot.reconcileMicrotaskDelay'")
  assertIncludes(nativeWindowEventService, 'this.requestFrame(() => {')
  assertNotIncludes(radiusRuntime, 'onCurrentWindowSnapshotChanged(')
  assertNotIncludes(radiusRuntime, 'onCurrentWindowChanged(')
  assertNotIncludes(snapshotObserver, 'window.setTimeout(')

  const nativeSnapshotFold = sliceBetween(
    radiusRuntime,
    'const reconcileNativeWindowHandles = React.useCallback(',
    'const handleNativeWindowChanged = (',
  )
  assertIncludes(nativeSnapshotFold, 'nativeTabWindowState.reconcileHandles({')
  assertIncludes(handleReconciliation, 'let nativeGroups: readonly BrowserShellElectronWebContentsTabGroup[]')
  assertIncludes(handleReconciliation, 'buildTabGroupsFromNativeSnapshots(')
  assertIncludes(handleReconciliation, 'tabSlotsStateEqual(input.currentLayout, nextLayout)')
  assertIncludes(handleReconciliation, 'manager.foldNativeSnapshotStates(')
  assertIncludes(handleReconciliation, 'const snapshotActiveTabId = input.nativeSnapshot?.activeTabId')
  assertIncludes(handleReconciliation, 'eligibleAsNativeActive(snapshotActiveTabId)')
  assertNotIncludes(handleReconciliation, 'nextActiveTabId = nativeIds[0]')
  assertNotIncludes(nativeSnapshotFold, '{ notify: false }')
  assertIncludes(nativeSnapshotFold, 'activeContentViewRegistry.setActiveCellId(reconciledLayout.focusedCellId')
  assertIncludes(nativeSnapshotFold, 'layoutChanged,')
  assertIncludes(nativeSnapshotFold, 'nativeTabWindowState.foldAcceptedSnapshot(nativeSnapshot, nextActiveId')
  assertNotIncludes(radiusRuntime, "const browserTabIdentityKey = browser.tabs.map((tab) => tab.tabId).join(',')")
})

test('central current-window emitter preserves Radius payload shape and cancels observer echoes', () => {
  const service = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_service.cc',
  )
  const browserWindow = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/browser_window/electron_browser_window_interface.cc',
  )
  const browserWindowHeader = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/browser_window/electron_browser_window_interface.h',
  )

  const emitter = sliceBetween(
    service,
    'bool WebContentsServiceImpl::EmitCurrentWindowWebContentsChanged(',
    'WebContentsServiceImpl::WebContentsServiceImpl(',
  )
  const payloadHelper = sliceBetween(
    service,
    'enum class CurrentWindowLayoutReadMode',
    '}  // namespace',
  )

  assertOrder(
    payloadHelper,
    [
      'kConsumeChangedEdge',
      'kPeekOnly',
      'bool increment_revision',
      'IncrementCurrentWindowRevisionForEmbedder(embedder)',
      'CurrentWindowRevisionForEmbedder(embedder)',
      'NormalizeCurrentWindowCauseJson(cause_json, fallback_source)',
      'WebContentsHolder::GetIdsForEmbedder(embedder)',
      'WebContentsHolder::GetTabLayoutJsonForEmbedder(',
      'WebContentsHolder::PeekTabLayoutJsonForEmbedder(',
      'CurrentWindowTabStatesJson(embedder)',
      'CurrentWindowTabGroupsJson(embedder)',
      'WebContentsHolder::CurrentWindowActiveWcIdForEmbedder(embedder)',
    ],
    'current-window payload collection',
  )
  assertOrder(
    emitter,
    [
      'CollectCurrentWindowWebContentsPayload(',
      'CurrentWindowLayoutReadMode::kConsumeChangedEdge',
      'OnCurrentWindowWebContentsChanged(',
      'payload.wc_ids',
      'payload.layout_json',
      'payload.tab_states_json',
      'payload.tab_groups_json',
      'payload.active_wc_id',
    ],
    'current-window main event payload',
  )
  assertIncludes(
    emitter,
    'embedder, cause_json, fallback_source, increment_revision,',
  )
  assertOrder(
    emitter,
    [
      'OnCurrentWindowWebContentsChanged(',
      'OnCurrentWindowTabLayoutChanged(',
      'browser_window::NotifyElectronBrowserWindowCurrentWindowEventEmitted(',
    ],
    'current-window fanout then observer echo cancellation',
  )

  assertIncludes(
    browserWindowHeader,
    'void NotifyElectronBrowserWindowCurrentWindowEventEmitted(',
  )

  const noteManualEmit = sliceBetween(
    browserWindow,
    'void ElectronBrowserWindowInterface::NoteCurrentWindowEventEmitted(',
    'void ElectronBrowserWindowInterface::NotifyActiveTabDidChange(',
  )
  assertIncludes(noteManualEmit, 'embedder != GetHolderEmbedderWebContents()')
  assertOrder(
    noteManualEmit,
    ['pending_current_window_model_observer_emit_ = false;', '++current_window_model_observer_emit_generation_'],
    'manual current-window emit cancellation',
  )

  const bridge = sliceBetween(
    browserWindow,
    'void NotifyElectronBrowserWindowCurrentWindowEventEmitted(',
    '}  // namespace electron::browser_window',
  )
  assertIncludes(bridge, 'FindBrowserWindowForHolderEmbedderWebContents(embedder)')
  assertIncludes(bridge, 'browser_window->NoteCurrentWindowEventEmitted(embedder);')

  const holderLookup = sliceBetween(
    browserWindow,
    'ElectronBrowserWindowInterface* FindBrowserWindowForHolderEmbedderWebContents(',
    'ElectronBrowserWindowInterface* AsLiveElectronBrowserWindowInterface(',
  )
  assertIncludes(holderLookup, 'GetRequiredGlobalBrowserCollection()->ForEach(')
  assertIncludes(holderLookup, 'ElectronBrowserWindowInterface::Get(')
  assertIncludes(holderLookup, 'electron_browser->GetHolderEmbedderWebContents() == embedder')
})

test('layout-only native mutations publish one complete revisioned snapshot tuple', () => {
  const service = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_service.cc',
  )
  const mojom = readWorkspaceFile(
    'electron-dev/src/electron/shell/common/api/electron_api_contents_view.mojom',
  )
  const native = readWorkspaceFile(
    'electron-dev/src/electron/shell/renderer/api/electron_api_web_contents_native.cc',
  )
  const renderer = readWorkspaceFile(
    'electron-dev/src/electron/lib/renderer/web-contents/web-contents.ts',
  )

  const layoutNotifier = sliceBetween(
    service,
    'void WebContentsServiceImpl::NotifyCurrentWindowTabLayoutChanged(',
    'void WebContentsServiceImpl::PushCurrentWindowNotificationSuppression(',
  )
  assertIncludes(layoutNotifier, 'EmitCurrentWindowWebContentsChanged(')
  assertNotIncludes(layoutNotifier, 'IncrementCurrentWindowRevisionForEmbedder(')
  assertNotIncludes(layoutNotifier, 'OnCurrentWindowTabLayoutChanged(')

  const eventContract = sliceBetween(
    mojom,
    'OnCurrentWindowWebContentsChanged(',
    'OnCurrentWindowTabLayoutChanged(',
  )
  for (const field of ['string layout_json', 'string tab_states_json', 'string tab_groups_json']) {
    assertIncludes(eventContract, field)
  }

  const nativeEvent = sliceBetween(
    native,
    'void OnCurrentWindowWebContentsChanged(',
    'void OnCurrentWindowTabLayoutChanged(',
  )
  for (const field of ['detail.Set("layoutJson"', 'detail.Set("tabStatesJson"', 'detail.Set("tabGroupsJson"']) {
    assertIncludes(nativeEvent, field)
  }

  const rendererEvent = sliceBetween(
    renderer,
    "if (event.type === 'current-window-webcontents-changed')",
    "if (event.type === 'current-window-tab-layout-changed')",
  )
  assertIncludes(rendererEvent, "layoutJson: typeof event.layoutJson === 'string'")
  assertIncludes(rendererEvent, "tabGroupsJson: typeof event.tabGroupsJson === 'string'")
  assertIncludes(rendererEvent, "typeof event.activeTabId === 'number' && event.activeTabId > 0")
  assertIncludes(rendererEvent, 'activeTabIdFromCurrentWindowDispatchStates(states)')

  const snapshotBuilder = sliceBetween(
    renderer,
    'function createCurrentWindowSnapshot(',
    'function emitCurrentWindowSnapshot(',
  )
  assertIncludes(snapshotBuilder, 'const nativeGroups = parseCurrentWindowTabGroupsJson(nativeState?.tabGroupsJson);')
  assertIncludes(snapshotBuilder, 'groups: nativeGroups ??')
})

test('frame activation uses the active id selector without invalidating stable slot structure', () => {
  const tabsContext = readWorkspaceFile(
    'radius/src/renderer/features/tabs/context/tabs-context.tsx',
  )
  const frameSession = readWorkspaceFile(
    'radius/src/renderer/features/shell/hooks/use-browser-shell-frame-session.ts',
  )

  assertIncludes(tabsContext, 'const tabsFrameTabSlots = useStableTabsBarTabSlots(')
  assertNotIncludes(
    sliceBetween(tabsContext, 'function tabSlotViewsHaveSameTabsBarStructure(', 'function useStableTabsBarTabSlots('),
    'slot.active',
  )
  const activeSlotSelector = sliceBetween(
    frameSession,
    'const activeSlot = (',
    'const visibleLeaves = React.useMemo',
  )
  assertIncludes(activeSlotSelector, 'activeTabId === null')
  assertIncludes(activeSlotSelector, 'leaf.tabId === activeTabId')
  assertIncludes(activeSlotSelector, 'tabSlots.find((slot) => slot.active)')
})

test('successful fast-close calls publish one authoritative event while blocked calls remain read-only', () => {
  const service = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_service.cc',
  )
  const mojom = readWorkspaceFile(
    'electron-dev/src/electron/shell/common/api/electron_api_contents_view.mojom',
  )
  const native = readWorkspaceFile(
    'electron-dev/src/electron/shell/renderer/api/electron_api_web_contents_native.cc',
  )
  const renderer = readWorkspaceFile(
    'electron-dev/src/electron/lib/renderer/web-contents/web-contents.ts',
  )

  const singleClose = sliceBetween(
    service,
    'WebContentsServiceImpl::CommitFastCurrentWindowTabClose(',
    'void WebContentsServiceImpl::CloseFastIfNoBeforeUnload(',
  )
  assertIncludes(singleClose, 'if (closed)')
  assertNotIncludes(singleClose, 'PublishCompactCurrentWindowMutation(')
  assertIncludes(singleClose, 'result.closed = closed;')

  const singleCloseReply = sliceBetween(
    service,
    'void WebContentsServiceImpl::CloseFastIfNoBeforeUnload(',
    'void WebContentsServiceImpl::CloseTabsFastIfNoBeforeUnload(',
  )
  assertIncludes(singleCloseReply, 'CommitFastCurrentWindowTabClose(')
  assertOrder(
    singleCloseReply,
    ['std::move(callback).Run(', 'PublishCompactCurrentWindowMutation(embedder, cause_json);'],
    'single close reply before structural publication',
  )
  assertNotIncludes(singleCloseReply, 'EmitCurrentWindowWebContentsChanged(')

  const multiClose = sliceBetween(
    service,
    'void WebContentsServiceImpl::CloseTabsFastIfNoBeforeUnload(',
    'void WebContentsServiceImpl::AdoptIntoCurrentWindow(',
  )
  assertIncludes(multiClose, 'if (!closed_wc_ids.empty())')
  assertOrder(
    multiClose,
    ['std::move(callback).Run(', 'PublishCompactCurrentWindowMutation(embedder, cause_json);'],
    'multi-close reply before structural publication',
  )
  assertNotIncludes(multiClose, 'EmitCurrentWindowWebContentsChanged(')

  const contract = sliceBetween(
    mojom,
    'CloseFastIfNoBeforeUnload(',
    '// Adopt an existing holder-backed WebContents into the BrowserWindow',
  )
  assert.doesNotMatch(contract, /tab_states_json/)
  assert.match(contract, /double service_total_ms, double restore_registration_ms/)

  const singleNative = sliceBetween(
    native,
    'v8::Local<v8::Promise> CloseFastIfNoBeforeUnload_(',
    'v8::Local<v8::Value> CloseTabsFastIfNoBeforeUnload_(',
  )
  assertIncludes(singleNative, 'result.Set("activeTabId", active_wc_id);')
  assertIncludes(singleNative, 'result.Set("serviceTotalMs", service_total_ms);')
  assertNotIncludes(singleNative, 'tabStatesJson')

  const multiNative = sliceBetween(
    native,
    'v8::Local<v8::Value> CloseTabsFastIfNoBeforeUnload_(',
    'v8::Local<v8::Promise> Close_(',
  )
  assertIncludes(multiNative, 'result.Set("activeTabId", active_wc_id);')
  assertNotIncludes(multiNative, 'tabStatesJson')

  const rendererStateHelper = sliceBetween(
    renderer,
    'function currentWindowDispatchStates(',
    'function clearDeferredCurrentWindowSnapshot(',
  )
  assertOrder(
    rendererStateHelper,
    [
      '[...parseCurrentWindowTabStatesJson(state.tabStatesJson).values()]',
      'if (nativeStates.length > 0) return nativeStates;',
      'return createCurrentWindowSnapshot(anchor, {',
      'nativeState: state',
    ],
    'renderer sparse current-window state fallback',
  )
  assertIncludes(rendererStateHelper, 'function activeTabIdFromCurrentWindowDispatchStates(')
  assertOrder(
    rendererStateHelper,
    [
      'function readCurrentWindowStateIds(',
      'normalizeCurrentWindowSnapshotRevision(state.revision, currentWindowSnapshotRevision)',
      'function createCurrentWindowReplySnapshot(',
      'return createCurrentWindowSnapshot(anchor, { revision, cause, nativeState: state });',
    ],
    'renderer reply-only current-window payload helpers',
  )

  const rendererStateDispatch = sliceBetween(
    renderer,
    'function emitCurrentWindowStateSnapshot(',
    'function commitAndDispatchCurrentWindowIds(',
  )
  assertOrder(
    rendererStateDispatch,
    [
      'const states = currentWindowDispatchStates(state, anchor, cause, revision);',
      'activeTabIdFromNativeCurrentWindowState(state)',
    ],
    'renderer current-window state dispatch',
  )

  const rendererEventSubscription = sliceBetween(
    renderer,
    'function ensureEventSubscription()',
    '// =============================================================================',
  )
  assert.match(
    rendererEventSubscription,
    /if \(event\.type === 'current-window-webcontents-changed'\)[\s\S]*const states = isCompactCurrentWindowMutationCause\(cause\)[\s\S]*currentWindowDispatchStates\(state, undefined, cause, revision\)[\s\S]*typeof event\.activeTabId === 'number' && event\.activeTabId > 0/,
  )
  assertIncludes(rendererEventSubscription, 'activeTabIdFromCurrentWindowDispatchStates(states)')

  const rendererCloseTabs = sliceBetween(
    renderer,
    'async closeTabs(',
    'async closeActiveTab(',
  )
  assertIncludes(rendererCloseTabs, 'const ack = readNativeCloseAck(nativeResult);')
  assertIncludes(rendererCloseTabs, 'acceptedRevision: ack.revision,')
  assertIncludes(rendererCloseTabs, 'snapshotDeferred: true')
  assertIncludes(rendererCloseTabs, 'activeTabId: ack.activeTabId,')
  assertNotIncludes(rendererCloseTabs, 'createCurrentWindowReplySnapshot(')
  assertNotIncludes(rendererCloseTabs, 'dispatchCurrentWindowStateIds(nativeResult, cause);')
  assertNotIncludes(rendererCloseTabs, 'emitCurrentWindowStateSnapshot(nativeResult, anchor, cause);')

  const rendererCloseActiveTab = sliceBetween(
    renderer,
    'async closeActiveTab(',
    'async createActiveTab(',
  )
  assertIncludes(rendererCloseActiveTab, 'const ack = readNativeCloseAck(nativeResult);')
  assertIncludes(rendererCloseActiveTab, 'acceptedRevision: ack.revision,')
  assertIncludes(rendererCloseActiveTab, 'snapshotDeferred: true,')
  assertIncludes(rendererCloseActiveTab, 'activeTabId: ack.activeTabId,')
  assertNotIncludes(rendererCloseActiveTab, 'createCurrentWindowReplySnapshot(')
  assertNotIncludes(rendererCloseActiveTab, 'dispatchCurrentWindowStateIds(nativeResult, cause);')
  assertNotIncludes(rendererCloseActiveTab, 'emitCurrentWindowStateSnapshot(nativeResult, anchor, cause);')
})

test('promote replies separate observer-covered and suppressed native insertion', () => {
  const holder = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc',
  )
  const service = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_service.cc',
  )

  const singleHolderPromote = sliceBetween(
    holder,
    'bool WebContentsHolder::PromoteDetachedIntoEmbedder(',
    'bool WebContentsHolder::PromoteDetachedManyIntoEmbedder(',
  )
  assertOrder(
    singleHolderPromote,
    [
      'if (suppress_current_window_notifications)',
      'current_window_notification_suppression.emplace(target_embedder);',
      'TryTransferHolderTabWithTabStripModel(',
      '*observer_covered_out = !suppress_current_window_notifications;',
      'return true;',
    ],
    'single native promotion observer coverage',
  )
  assertNotIncludes(singleHolderPromote, 'TabOrderByEmbedder')
  assertNotIncludes(singleHolderPromote, 'NotifyCurrentWindowWebContentsChanged(')

  const multiHolderPromote = sliceBetween(
    holder,
    'bool WebContentsHolder::PromoteDetachedManyIntoEmbedder(',
    'bool WebContentsHolder::MoveToIndex(int32_t wc_id, int32_t to_index)',
  )
  const multiHolderNativeCommit = sliceBetween(
    multiHolderPromote,
    'auto target_model_order =',
    '\n}',
  )
  assertOrder(
    multiHolderNativeCommit,
    [
      'ComputeTabStripModelOrderForEmbedder(target_embedder);',
      'if (!GetSupportedTabStripModelForEmbedder(target_embedder) ||',
      'TryTransferHolderTabWithTabStripModel(',
      '*observer_covered_out = true;',
      'return true;',
    ],
    'batch native promotion observer coverage',
  )
  assertNotIncludes(multiHolderPromote, 'should_fallback')
  assertNotIncludes(multiHolderPromote, 'TabOrderByEmbedder')
  assertNotIncludes(multiHolderPromote, 'SetEmbedderWebContents(target_embedder)')

  const singlePromoteCommit = sliceBetween(
    service,
    'WebContentsServiceImpl::CommitPromoteDetachedCurrentWindowTab(',
    'void WebContentsServiceImpl::PromoteToCurrentWindow(',
  )
  assertOrder(
    singlePromoteCommit,
    [
      '/*suppress_current_window_notifications=*/true',
      'if (!observer_covered) {',
      'NotifyCurrentWindowTabMutationAck(',
      'NotifyCurrentWindowWebContentsChanged(',
    ],
    'suppressed single promotion owns compact ACK and canonical commit',
  )

  const multiServicePromote = sliceBetween(
    service,
    'void WebContentsServiceImpl::PromoteManyToCurrentWindow(',
    'void WebContentsServiceImpl::MoveToIndex(',
  )
  assertOrder(
    multiServicePromote,
    [
      'bool observer_covered = false;',
      '&observer_covered);',
      'if (promoted_count > 0 && !observer_covered) {',
      'EmitCurrentWindowWebContentsChanged(',
      '} else {',
      'CollectCurrentWindowWebContentsPayload(',
      '/*increment_revision=*/false',
    ],
    'batch promotion emits only when insertion was not observer-covered',
  )
})
test('observer-covered renderer transactions skip explicit current-window commits', () => {
  const renderer = readWorkspaceFile(
    'electron-dev/src/electron/lib/renderer/web-contents/web-contents.ts',
  )

  const marker = sliceBetween(
    renderer,
    'function markCurrentWindowTransactionObserverCovered()',
    'function runWebContentsTabTransaction',
  )
  assertOrder(
    marker,
    [
      'if (tabTransactionDepth > 0) {',
      'currentWindowTransactionCommitAlreadyApplied = true;',
    ],
    'observer-covered transaction marker',
  )

  const transactionRunner = sliceBetween(
    renderer,
    'function runWebContentsTabTransaction',
    'function ensureEventSubscription',
  )
  assertOrder(
    transactionRunner,
    [
      'const mustCommitCurrentWindowTransaction = currentWindowTransactionNeedsCommit;',
      'const shouldCommit =',
      '(!currentWindowTransactionCommitAlreadyApplied || currentWindowTransactionNeedsCommit);',
      'if (outermost && shouldCommit && (succeeded || mustCommitCurrentWindowTransaction)) {',
      'commitCurrentWindowOperation(normalizeCurrentWindowOperationCause(options.cause, \'native\'));',
    ],
    'forced commits still outrank observer-covered skips',
  )

  const nativeCompiler = sliceBetween(
    renderer,
    'function compileNativeTabStripTransactionPlan(',
    'function liveHandles()',
  )
  assertOrder(
    nativeCompiler,
    [
      "if (operation.type === 'moveTabs') {",
      "type: 'moveTabs',",
      'applyStagedMove(stagedOrder, movingIds, toIndex, joinTarget?.id);',
    ],
    'transactional tab reorders compile directly into the native plan',
  )

  const moveTabs = sliceBetween(
    renderer,
    '  moveTabs(tabs: readonly WebContentsRef[], options: WebContentsMoveTabsOptions): WebContentsMoveTabsResult {',
    '  duplicateTab(source: WebContentsRef, options: WebContentsDuplicateTabOptions = {}): WebContents {',
  )
  assertOrder(
    moveTabs,
    [
      'const joinTarget = placementGroupJoinTarget(options.placement);',
      'const baseHandles = current.filter((handle) => !movingIdSet.has(handle.id));',
      'const targetIndex = resolveGroupJoinPlacementIndex(joinTarget, baseHandles);',
      'const result = getBinding().moveTabsToIndex(movingIds, targetIndex, { groupId: joinTarget.id });',
      'markCurrentWindowTransactionObserverCovered();',
      'invalidateGroupRunMembershipCache();',
    ],
    'existing-group joins commit through the native bulk move/group primitive',
  )
  assertNotIncludes(
    moveTabs,
    'applyCurrentWindowTabOrder(next)',
    'moveTabs must not apply a renderer-computed full tab order',
  )

  const fromId = sliceBetween(
    renderer,
    '  fromId(\n    wcId: number,',
    '  fromIds(',
  )
  assertOrder(
    fromId,
    [
      'const result = binding.adoptIntoCurrentWindow(wcId, adoptionIndex);',
      'if (!result?.success) {',
      'adoptedEventClient = true;',
      'markCurrentWindowTransactionObserverCovered();',
      'invalidateGroupRunMembershipCache();',
    ],
    'transactional fromId adoption is observer-covered',
  )

  const fromIds = sliceBetween(
    renderer,
    '  fromIds(\n    wcIds: readonly number[],',
    '  /**\n   * Return handle-backed WebContents currently owned by this BrowserWindow',
  )
  assertOrder(
    fromIds,
    [
      'const result = binding.adoptIntoCurrentWindow(wcId, adoptionIndex);',
      'if (!result?.success) {',
      'adoptedEventClient = true;',
      'markCurrentWindowTransactionObserverCovered();',
      'invalidateGroupRunMembershipCache();',
    ],
    'transactional fromIds adoption is observer-covered',
  )

  const groupTabs = sliceBetween(
    renderer,
    '  groupTabs(tabs: readonly WebContentsRef[], options: WebContentsTabGroupPlacementOptions = {}): number {',
    '  ungroupTabs(tabs: readonly WebContentsRef[]): boolean {',
  )
  assertOrder(
    groupTabs,
    [
      'const joinsExistingGroup = typeof options.groupId === \'number\' && options.groupId > 0;',
      'if (joinsExistingGroup) {',
      'const moveResult = getBinding().moveTabsToIndex(wcIds, targetIndex, { groupId: options.groupId });',
      'if (!moveResult.success) {',
      'markCurrentWindowTransactionObserverCovered();',
      'result = { success: true, groupId: options.groupId as number };',
      'result = getBinding().groupTabs(wcIds, options.groupId);',
      'const update: { collapsed?: boolean; color?: string; title?: string; metadata?: unknown } = {};',
      'if (Object.keys(update).length > 0 && wcIds.length > 0) {',
      'keep the explicit transaction commit as the coalescing boundary.',
      'normalizeTabGroupResult(',
      'forceCurrentWindowTransactionCommit();',
    ],
    'existing group membership uses native bulk move and simple group creation remains observer-covered',
  )
  assertIncludes(
    groupTabs,
    'markCurrentWindowTransactionObserverCovered();',
    'groupTabs mutations that are covered by native observers should mark the transaction covered',
  )
  assertNotIncludes(
    groupTabs,
    'orderCurrentWindowHandlesForGroupIndexAfterJoin',
    'groupTabs must not repair existing-group order in the renderer',
  )

  const ungroupTabs = sliceBetween(
    renderer,
    '  ungroupTabs(tabs: readonly WebContentsRef[]): boolean {',
    '  setTabsPinned(',
  )
  assertOrder(
    ungroupTabs,
    [
      'const result = getBinding().ungroupTabs(wcIds);',
      'if (!result.success) {',
      'markCurrentWindowTransactionObserverCovered();',
    ],
    'transactional ungroup is observer-covered',
  )

  const setPinned = sliceBetween(
    renderer,
    '  setTabsPinned(',
    '  setTabPinned(tab: WebContentsRef, pinned: boolean',
  )
  assertIncludes(setPinned, 'return webContents.setTabsPinned([tab], pinned, options);')
  assertOrder(
    setPinned,
    [
      'const shouldApplyPlacement = !pinOptions.preserveOrder && placement !== undefined;',
      'const plan = buildPinnedStateAndOrderPlan(',
      'if (!plan.changed) return false;',
      'const result = getBinding().setPinnedStateAndOrder(',
      'if (!result.success) {',
      'if (!result.changed) return false;',
      'queueCurrentWindowStateForTransaction(',
      'markCurrentWindowTransactionObserverCovered();',
    ],
    'transactional pin state and order commit through one native operation and one final snapshot',
  )
  assertNotIncludes(
    setPinned,
    'webContents.ungroupTabs([handle])',
    'pinning must rely on Chromium SetTabPinned to clear group membership',
  )
  assertNotIncludes(
    setPinned,
    'handle.setPinned(pinned)',
    'setTabPinned must not split pin state from pinned order',
  )
  assertNotIncludes(
    setPinned,
    'moveTabsToIndex',
    'setTabPinned must not decompose one pinned reorder into per-tab moves',
  )

  const pinnedPlan = sliceBetween(
    renderer,
    'function buildPinnedStateAndOrderPlan(',
    'function groupOptionsFromInput(',
  )
  assertOrder(
    pinnedPlan,
    [
      'if (seen.has(id)) {',
      "throw new Error('Pinned tab order contains a duplicate tab');",
      'seen.add(id);',
      "throw new Error('Pinned tab order contains a tab outside the current window');",
      "throw new Error('Pinned tab order contains a tab outside the final pinned set');",
      'const targetIndex =',
      '!pinned && shouldApplyPlacement',
      'const pinnedOrderChanged =',
    ],
    'pinned order planning rejects malformed input before the native mutation',
  )
  assertNotIncludes(
    pinnedPlan,
    'getBinding()',
    'pinned planning must stay side-effect free so invalid input rolls back completely',
  )

  const updateGroup = sliceBetween(
    renderer,
    '  updateTabGroup(\n    groupId: number,\n    properties:',
    '  moveTabGroup(groupId: number, index: number, anchor?: WebContentsRef): WebContentsTabGroup {',
  )
  assertOrder(
    updateGroup,
    [
      'const group = normalizeTabGroupResult(',
      'markCurrentWindowTransactionObserverCovered();',
      'return group;',
    ],
    'transactional group visual/metadata writes do not need an extra commit',
  )

  const moveGroup = sliceBetween(
    renderer,
    '  moveTabGroup(groupId: number, index: number, anchor?: WebContentsRef): WebContentsTabGroup {',
    '  moveTabGroupToCurrentWindow(',
  )
  assertOrder(
    moveGroup,
    [
      'const group = normalizeTabGroupResult(',
      'markCurrentWindowTransactionObserverCovered();',
      'return group;',
    ],
    'transactional group moves do not need an extra commit',
  )
})

test('explicit renderer transaction commits remain required for create/layout coalescing boundaries', () => {
  const renderer = readWorkspaceFile(
    'electron-dev/src/electron/lib/renderer/web-contents/web-contents.ts',
  )
  const holder = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc',
  )
  const service = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_service.cc',
  )

  const transactionHelpers = sliceBetween(
    renderer,
    'function forceCurrentWindowTransactionCommit()',
    'function runWebContentsTabTransaction',
  )
  assertOrder(
    transactionHelpers,
    [
      'if (tabTransactionDepth > 0) {',
      'currentWindowTransactionNeedsCommit = true;',
    ],
    'forced transaction commit helper',
  )

  const createTab = sliceBetween(
    renderer,
    '  createTab(params: WebContentsCreateTabParams = {}): WebContents {',
    '  createTabs(paramsList: readonly WebContentsCreateTabParams[] = []): WebContents[] {',
  )
  assertOrder(
    createTab,
    [
      'if (tabTransactionDepth > 0) {',
      'nativeParams.suppressCurrentWindowNotification = true;',
      'forceCurrentWindowTransactionCommit();',
    ],
    'single create inside a transaction is announced by the final commit',
  )

  const createTabs = sliceBetween(
    renderer,
    '  createTabs(paramsList: readonly WebContentsCreateTabParams[] = []): WebContents[] {',
    '  moveTabs(tabs: readonly WebContentsRef[], options: WebContentsMoveTabsOptions): WebContentsMoveTabsResult {',
  )
  assertOrder(
    createTabs,
    [
      'if (tabTransactionDepth > 0) {',
      'nativeParams.suppressCurrentWindowNotification = true;',
      'forceCurrentWindowTransactionCommit();',
      'const handles = webContents.createMany(nativeParamsList);',
    ],
    'batched creates inside a transaction are announced by the final commit',
  )

  const serviceCreateMany = sliceBetween(
    service,
    'void WebContentsServiceImpl::CreateMany(',
    'void WebContentsServiceImpl::AddRef(',
  )
  assertOrder(
    serviceCreateMany,
    [
      'const bool requested_suppression =',
      'create_params->suppress_current_window_notification = true;',
      'if (wc_id > 0 && !detached && !requested_suppression)',
      'should_notify_current_window = true;',
      'if (should_notify_current_window && embedder_web_contents) {',
      'WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged(',
    ],
    'native createMany only emits when the renderer did not request transaction coalescing',
  )

  const setTabLayout = sliceBetween(
    renderer,
    '  setTabLayoutSnapshot(layout: WebContentsTabLayoutState, anchor?: WebContentsRef): WebContentsTabLayoutSnapshot {',
    '  /**\n   * Non-blocking variant of `setTabLayoutSnapshot`',
  )
  assertOrder(
    setTabLayout,
    [
      'const result = getBinding().setTabLayout(anchorWcId, JSON.stringify(layout));',
      'if (!result.success) {',
      'layout-only event for this write.',
      'forceCurrentWindowTransactionCommit();',
      'return parseTabLayoutSnapshot(result);',
    ],
    'layout writes force the enclosing current-window commit',
  )

  const holderSetLayout = sliceBetween(
    holder,
    'bool WebContentsHolder::SetTabLayoutJson(',
    'void WebContentsHolder::PushAutoDiscardableLiveState()',
  )
  assertIncludes(holderSetLayout, 'WebContentsServiceImpl::NotifyCurrentWindowTabLayoutChanged(')
  assertNotIncludes(
    holderSetLayout,
    'WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged(',
    'layout writes only emit layout events natively, so renderer transactions must retain the final commit',
  )

  const splitTabs = sliceBetween(
    renderer,
    '  splitTabs(\n    anchorTab: WebContentsRef,',
    '  splitTabWithNewTab(',
  )
  assertOrder(
    splitTabs,
    [
      'const result = webContents.applyTabTransaction({',
      "operations: [{ type: 'splitTabs', anchorTab, targetTab, options }]",
      'return result.snapshot.layout;',
    ],
    'split tab commands use the native transaction compiler and committed layout snapshot',
  )

  const restoreWindowSession = sliceBetween(
    renderer,
    '  restoreWindowSession(\n    session: WebContentsRestoreWindowSession,',
    '  /**\n   * Subscribe to browser-process changes',
  )
  assertOrder(
    restoreWindowSession,
    [
      'const nativeResult = getBinding().restoreWindowSession(',
      'diagnostics = parseRestoreDiagnostics(nativeResult.diagnosticsJson);',
      'const adopted = new Map(webContents.fromIds(adoptIds, {',
      'initialObservedStates,',
      'const handle = adopted.get(wcId);',
      'if (handles.length > 0 && session.layout) {',
      'webContents.setTabLayout(restoreLayoutForHandles(session, handles, tabs), handles[0]);',
      'snapshot: createCurrentWindowSnapshot(handles[0] ?? undefined),',
    ],
    'restore applies renderer layout after native restore, so the transaction commit remains the coalescing boundary',
  )
  assert.equal(countMatches(restoreWindowSession, /webContents\.fromIds\(/g), 1,
    'restore validates and adopts the batch once')
  assertNotIncludes(restoreWindowSession, 'webContents.fromId(',
    'restore must not revalidate whole-window membership once per tab')
})

test('Radius tab transactions mirror accepted native snapshots', () => {
  const tabManager = readWorkspaceFile('radius/src/renderer/features/tabs/runtime/tab-manager.ts')
  const contentviewRuntime = readWorkspaceFile(
    'radius/src/renderer/features/tabs/hooks/use-contentview-runtime.ts',
  )
  const workspaceModel = readWorkspaceFile(
    'radius/src/renderer/features/tabs/workspace/tab-workspace-model.ts',
  )
  const sidebarDragService = readWorkspaceFile(
    'radius/src/renderer/features/tabs/runtime/renderer-sidebar-tab-drag-service.ts',
  )
  const browserPresentationService = readWorkspaceFile(
    'radius/src/renderer/features/tabs/runtime/renderer-browser-presentation-service.ts',
  )

  const open = sliceBetween(
    tabManager,
    '  open(url?: string, options: TabAttachOptions = {}): WebContentsHandle {',
    '  /**\n   * Create the hidden, detached, already-navigated warm newtab surface',
  )
  assertOrder(
    open,
    [
      'const result = this.applyNativeTabTransaction({',
      "label: 'tab-manager.open'",
      'this.foldNativeSnapshotOrder(result.snapshot.ids, [handle])',
    ],
    'open tab snapshot sync',
  )
  assertNotIncludes(
    open,
    'this.syncLocalOrderFromNative()',
    'open tab must not reread current-window order after the native transaction',
  )

  const splitWithNewTab = sliceBetween(
    tabManager,
    '  splitWithNewTab(',
    '  moveSplitTab(',
  )
  assertOrder(
    splitWithNewTab,
    [
      'const result = this.applyNativeTabTransaction({',
      "label: 'tab-manager.split-with-new-tab'",
      'this.foldNativeSnapshotOrder(result.snapshot.ids, [tab])',
    ],
    'split with new tab snapshot sync',
  )
  assertNotIncludes(
    splitWithNewTab,
    'this.syncLocalOrderFromNative()',
    'split tab create must not reread current-window order after the native transaction',
  )

  const duplicate = sliceBetween(
    tabManager,
    '  duplicate(\n    source: WebContentsHandle,',
    '  close(wc: WebContentsHandle): void {',
  )
  assertOrder(
    duplicate,
    [
      'const result = this.applyNativeTabTransaction({',
      "label: 'tab-manager.duplicate'",
      'this.foldNativeSnapshotOrder(result.snapshot.ids, [handle])',
    ],
    'duplicate tab snapshot sync',
  )
  assertNotIncludes(
    duplicate,
    'this.syncLocalOrderFromNative()',
    'duplicate tab must not reread current-window order after the native transaction',
  )

  const move = sliceBetween(
    tabManager,
    '  move(wc: WebContentsHandle, to: number): void {',
    '  reorder(orderedHandles: readonly WebContentsHandle[]): void {',
  )
  assertOrder(
    move,
    [
      'const result = this.applyNativeTabTransaction({',
      "label: 'tab-manager.move'",
      'this.foldNativeSnapshotOrder(result.snapshot.ids, [wc])',
    ],
    'single tab move snapshot sync',
  )
  assertNotIncludes(
    move,
    'this.syncLocalOrderFromNative()',
    'single tab move must not reread current-window order after the native transaction',
  )

  const reorder = sliceBetween(
    tabManager,
    '  reorder(orderedHandles: readonly WebContentsHandle[]): void {',
    '  private applyContiguousBlockReorder',
  )
  assertOrder(
    reorder,
    [
      'const result = this.applyNativeTabTransaction({',
      "label: 'tab-manager.reorder'",
      'this.foldNativeSnapshotOrder(result.snapshot.ids, next)',
    ],
    'multi-step reorder snapshot sync',
  )
  assertIncludes(
    reorder,
    'this.foldNativeSnapshotOrder(result.snapshot.ids, next)\n      return',
    'multi-step reorder must stop after applying the accepted native snapshot',
  )

  const blockReorder = sliceBetween(
    tabManager,
    '  private applyContiguousBlockReorder',
    '  /**\n   * Fold one complete authoritative native snapshot',
  )
  assertOrder(
    blockReorder,
    [
      'const result = this.applyNativeTabTransaction({',
      "label: 'tab-manager.reorder-block'",
      'this.foldNativeSnapshotOrder(result.snapshot.ids, move.handles)',
    ],
    'contiguous block reorder snapshot sync',
  )
  assertNotIncludes(
    blockReorder,
    'this.syncLocalOrderFromNative()',
    'contiguous block reorder must not reread current-window order after the native transaction',
  )

  const snapshotSync = sliceBetween(
    tabManager,
    '  foldNativeSnapshotOrder(',
    '  list(): readonly WebContentsHandle[]',
  )
  assertIncludes(snapshotSync, 'const handle = handleById.get(id)')
  assertNotIncludes(snapshotSync, 'getWebContentsNamespace().fromId')
  assertNotIncludes(snapshotSync, 'getWebContentsNamespace().getAll')
  assertNotIncludes(
    snapshotSync,
    'resolveMissing',
    'transaction snapshot folding has no mutation-time adoption option',
  )

  const runtimeTransaction = sliceBetween(
    sidebarDragService,
    '  readonly moveTabToSidebarSlot = async (',
    '  private nextOperationId(',
  )
  assertOrder(
    runtimeTransaction,
    [
      'outcome = await binding.workspaceModel.moveTabsToSlot(',
      'currentBinding.presentCommitted({',
      'transactionSnapshotGate.complete(operationId, committedSnapshot)',
    ],
    'sidebar drag service publishes the complete native result before acknowledging the command',
  )
  assert.ok(
    runtimeTransaction.lastIndexOf('acceptedRevision: committedSnapshot.revision ?? 0') >
      runtimeTransaction.indexOf('transactionSnapshotGate.complete(operationId, committedSnapshot)'),
    'sidebar drag service acknowledges only after completing the event/reply gate',
  )
  assertNotIncludes(
    runtimeTransaction,
    'manager.syncLocalOrderFromNative()',
    'sidebar drag service must not reread current-window order after the native transaction',
  )

  const acceptedTransaction = sliceBetween(
    contentviewRuntime,
    '  const noteAcceptedNativeTabTransaction = React.useCallback((',
    '  const activeGuestFocusRequestIdRef',
  )
  assertOrder(
    acceptedTransaction,
    [
      'foldCommittedNativeSnapshotRef.current(result.snapshot)',
      'noteAcceptedNativeTabRevision(',
      'noteAcceptedNativeLayoutRevision(',
    ],
    'all Radius-authored native transactions fold before advancing acknowledgement fences',
  )
  assertNotIncludes(acceptedTransaction, 'noteFoldedNativeSnapshotRevision(')

  const refreshTabPresentation = sliceBetween(
    contentviewRuntime,
    '  const refreshTabPresentation = React.useCallback(',
    '  const scheduleDeferredTabPresentationRefresh = React.useCallback',
  )
  assertIncludes(
    refreshTabPresentation,
    'rendererTabContentRuntimeService.refreshBrowserPresentation(',
  )
  assertNotIncludes(refreshTabPresentation, 'workspaceModel.getLatest()')
  const serviceRefresh = sliceBetween(
    browserPresentationService,
    '  refresh(\n',
    '  getNavigationHistory(',
  )
  assertIncludes(serviceRefresh, 'const workspace = binding.workspaceModel.getLatest()')
  assertIncludes(serviceRefresh, 'const displayTabIds = workspace.displayTabIds')
  assertIncludes(serviceRefresh, 'const activeTabId = workspace.activeTabId')
  assertNotIncludes(serviceRefresh, 'displayTabIds[0]')
  assertNotIncludes(serviceRefresh, 'tabStripStore')
  assertNotIncludes(contentviewRuntime, 'function nativeTabStripIds(')
  assertNotIncludes(contentviewRuntime, 'unionNativeSnapshotIdsWithManagerOrder')
  assertNotIncludes(serviceRefresh, 'tabSlotsFromTabIds(')
  assertNotIncludes(serviceRefresh, 'setTabSlots(')
  assertNotIncludes(serviceRefresh, 'setActiveTabId(')
  assertNotIncludes(serviceRefresh, 'setPinnedTabIds(')

  const runtimeBlockReorder = sliceBetween(
    contentviewRuntime,
    '  const reorderTabBlock = React.useCallback(',
    '  /**\n   * Reorder the whole entry',
  )
  assertOrder(
    runtimeBlockReorder,
    [
      "label: 'runtime.reorder-tab-block'",
      "type: 'moveTabs'",
      'manager.foldNativeSnapshotOrder(result.snapshot.ids, movingHandles)',
      'refreshTabPresentation({}, undefined, { nativeSnapshot: result.snapshot })',
    ],
    'runtime block reorder uses one native move transaction and accepted snapshot',
  )
  assertNotIncludes(
    runtimeBlockReorder,
    'reorderManagerToTabIds',
    'runtime block reorder must not predict local order before native moveTabs',
  )

  const runtimeSingleReorder = sliceBetween(
    contentviewRuntime,
    '  const reorderTab = React.useCallback(',
    '  const reorderTabBlock = React.useCallback(',
  )
  assertOrder(
    runtimeSingleReorder,
    [
      "label: 'runtime.reorder-tab'",
      "type: 'moveTabs'",
      'manager.foldNativeSnapshotOrder(result.snapshot.ids, [wc])',
      'refreshTabPresentation({}, undefined, { nativeSnapshot: result.snapshot })',
    ],
    'runtime single reorder uses native move transaction and accepted snapshot',
  )
  assertNotIncludes(
    runtimeSingleReorder,
    'reorderManagerToTabIds',
    'runtime single reorder must not predict local order before native moveTabs',
  )

  const runtimeSetPinned = sliceBetween(
    contentviewRuntime,
    '  const setTabPinned = React.useCallback(',
    '  const setTabMuted = React.useCallback(',
  )
  assertIncludes(runtimeSetPinned, 'model.setTabPinned(tabId, pinned, options)')
  assertIncludes(runtimeSetPinned, 'tabSlotsRef.current = committed.snapshot.splits')
  assertIncludes(runtimeSetPinned, 'tabGroupsRef.current = committed.snapshot.groups')
  assertNotIncludes(runtimeSetPinned, 'applyNativeTabTransactionAndSync')
  assertNotIncludes(runtimeSetPinned, 'latestPinnedTabIdSet')
  assertNotIncludes(runtimeSetPinned, 'pinnedTabIdSetRef')
  assertNotIncludes(runtimeSetPinned, 'setPinnedTabIds')
  assertNotIncludes(contentviewRuntime, 'pinnedTabIdSetRef')
  assertNotIncludes(contentviewRuntime, 'setPinnedTabIds')

  // Stage-B write-through: the drag commit's native phase lives in the
  // workspace model.
  const workspaceModelSource = readWorkspaceFile(
    'radius/src/renderer/features/tabs/workspace/tab-workspace-model.ts',
  )
  const sidebarJoin = sliceBetween(
    workspaceModelSource,
    "label: 'workspace.sidebar-slot.join-group'",
    '} else if (!targetGroup) {',
  )
  assertIncludes(sidebarJoin, 'nextOrder = [...result.snapshot.ids]')
  assertIncludes(sidebarJoin, 'committedSnapshot = result.snapshot')
  assertNotIncludes(
    sidebarJoin,
    'manager.syncLocalOrderFromNative()',
    'sidebar group join must not reread current-window order after the native transaction',
  )

  const sidebarUngroup = sliceBetween(
    workspaceModelSource,
    '} else if (!targetGroup) {',
    '} else {',
  )
  assertIncludes(
    sidebarUngroup,
    "type: 'moveTabs'",
    'sidebar outside drops must express reorder through native moveTabs',
  )
  const sidebarMove = sliceBetween(
    contentviewRuntime,
    '      sidebarDragLifecycle: {',
    '      source: nativeBrowserShellTabsSource,',
  )
  assertIncludes(
    sidebarMove,
    'manager.foldNativeSnapshotOrder(committedNativeSnapshot.ids)',
    'sidebar drops fold the accepted native order during the atomic presentation handoff',
  )
  assertIncludes(sidebarUngroup, 'nextOrder = [...result.snapshot.ids]')
  assertIncludes(sidebarUngroup, 'committedSnapshot = result.snapshot')
  assertNotIncludes(
    sidebarUngroup,
    'reorderManagerToTabIds(nextOrder)',
    'sidebar outside drops must not pre-reorder the local manager before the native move',
  )
  assertNotIncludes(
    sidebarUngroup,
    'manager.syncLocalOrderFromNative()',
    'sidebar outside drops must not reread current-window order after the native transaction',
  )

  assertOrder(
    sliceBetween(
      workspaceModelSource,
      'async moveTabsToSlot(',
      'private async createNativeGroupForRecordAsync(',
    ),
    [
      'this.createNativeGroupForRecordAsync(',
      "label: 'workspace.sidebar-slot.join-group'",
      'committedSnapshot = result.snapshot',
    ],
    'sidebar group join mirrors Radius-only groups into native before rendering native snapshot',
  )

  assertNotIncludes(
    contentviewRuntime,
    'reorderManagerToTabIds',
    'runtime drag/group paths must not retain a local manager reorder fallback',
  )
  assertNotIncludes(
    contentviewRuntime,
    'Product-only group (no native group id): local reorder only.',
    'Radius-only groups must be mirrored to native before drag/drop instead of locally reordered',
  )

  const runtimeGroupReorder = sliceBetween(
    contentviewRuntime,
    '  const reorderTabGroup = React.useCallback(',
    '  const moveTabToSidebarSlot = rendererTabContentRuntimeService.moveTabToSidebarSlot',
  )
  // Stage-B write-through: the workspace model owns placement, the native
  // transaction, and the split-slot projection. React only updates its
  // imperative cursors and refreshes legacy presentation.
  assertOrder(
    runtimeGroupReorder,
    [
      'const committed = model.reorderGroup(groupId, newIndex, options)',
      'const latest = model.getLatest()',
      'tabSlotsRef.current = latest.splits',
      'committed.committedSnapshot ? { nativeSnapshot: committed.committedSnapshot } : {}',
    ],
    'runtime group reorder mirrors missing native group and renders committed native order',
  )
  assertNotIncludes(runtimeGroupReorder, 'orderTabSlotsByTabIds(')

  const runtimeAddToGroup = sliceBetween(
    contentviewRuntime,
    '  const addTabToGroup = React.useCallback(',
    '  const addTabToGroupRight = React.useCallback(',
  )
  // Stage-B write-through: the workspace model owns membership, the native
  // transaction, and the split-slot projection. React retains only its
  // editing-state and presentation tails.
  assertOrder(
    runtimeAddToGroup,
    [
      'const committed = model.addTabToGroup(tabId, groupId, tabIndex, options)',
      'const latest = model.getLatest()',
      'tabSlotsRef.current = latest.splits',
      'refreshTabPresentation(',
    ],
    'addTabToGroup waits for native grouping before ordering rendered slots',
  )
  assertNotIncludes(runtimeAddToGroup, 'orderTabSlotsByTabIds(')
  assertNotIncludes(
    runtimeAddToGroup,
    'orderTabIdsForGroupMembershipInsertion',
    'addTabToGroup must not precompute a local group insertion order before native accepts it',
  )

  const splitCommit = sliceBetween(
    workspaceModel,
    '  splitTabs(',
    '  /** Create a tab and split it with an existing anchor in one native commit. */',
  )
  assertIncludes(splitCommit, 'const nativeResult = this.native.applyTransaction({')
  assertIncludes(splitCommit, 'this.foldCommittedSplitSnapshot(nativeResult.snapshot, {')
  assertNotIncludes(
    splitCommit,
    'readNativeSnapshot()',
    'split commit must not reread current-window order after the native transaction',
  )
})

test('renderer tab transactions have no sequential JavaScript mutation fallback', () => {
  const renderer = readWorkspaceFile(
    'electron-dev/src/electron/lib/renderer/web-contents/web-contents.ts',
  )
  const service = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_service.cc',
  )
  const compiler = sliceBetween(
    renderer,
    'function compileNativeTabStripTransactionPlan(',
    'function liveHandles()',
  )
  const applyTransaction = sliceBetween(
    renderer,
    '  applyTabTransaction(transaction: WebContentsTabTransaction): WebContentsTabTransactionResult {',
    '  async applyTabTransactionAsync(',
  )

  assertIncludes(compiler, "if (operation.type === 'groupTabs')")
  assertIncludes(compiler, "type: 'setLayout'")
  assertIncludes(compiler, "type: 'splitTabs'")
  assertIncludes(compiler, "type: 'moveSplitTab'")
  assertIncludes(compiler, "type: 'unsplitTab'")
  assertIncludes(compiler, "if (operation.type === 'promoteDetachedTab')")
  assertIncludes(applyTransaction, 'const preparedCreateBurst = prepareDetachedCreateBurstTransaction(')
  assertIncludes(applyTransaction, 'transaction.expectedRevision !== undefined')
  assertIncludes(applyTransaction, 'prepareDetachedCreateSplitTransaction(operations)')
  assertIncludes(
    applyTransaction,
    'destroyPreparedTabTransactionCreates(preparedCreateGroup ?? preparedCreateBurst, preparedCreateSplit);',
  )
  assertIncludes(applyTransaction, 'nativePlan = compileNativeTabStripTransactionPlan(executableOperations);')
  assertIncludes(
    applyTransaction,
    'Tab transaction is not representable as one native semantic command; no JavaScript mutation fallback is allowed',
  )
  assertNotIncludes(applyTransaction, 'for (const operation of operations)')
  assertNotIncludes(applyTransaction, 'switch (operation.type)')

  const nativeTransaction = sliceBetween(
    service,
    'void WebContentsServiceImpl::ApplyTabStripTransaction(',
    'void WebContentsServiceImpl::MoveTabGroup(',
  )
  assertIncludes(nativeTransaction, 'content::BrowserContext* transaction_browser_context = nullptr;')
  assertIncludes(
    nativeTransaction,
    'holder->web_contents()->GetBrowserContext() !=\n              transaction_browser_context',
  )
  assertNotIncludes(
    sliceBetween(
      nativeTransaction,
      'auto validate_id =',
      'auto validate_layout_json =',
    ),
    'embedder->GetBrowserContext()',
    'transaction validation must compare tab profiles, not the shell embedder profile',
  )
})

test('model-first mutations rely on native observers and have no structural fallback', () => {
  const holder = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc',
  )
  const browserWindow = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/browser_window/electron_browser_window_interface.cc',
  )

  for (const [label, startMarker, endMarker] of [
    [
      'move',
      'bool WebContentsHolder::MoveToIndexWithTabStripModel(',
      'bool WebContentsHolder::SetPinnedWithTabStripModel(',
    ],
    [
      'pin',
      'bool WebContentsHolder::SetPinnedWithTabStripModel(',
      'bool WebContentsHolder::ActivateWithTabStripModel(',
    ],
    [
      'activation',
      'bool WebContentsHolder::ActivateWithTabStripModel(',
      'bool WebContentsHolder::SetSelectionWithTabStripModel(',
    ],
    [
      'selection',
      'bool WebContentsHolder::SetSelectionWithTabStripModel(',
      'std::vector<int32_t> WebContentsHolder::GetIdsForEmbedder(',
    ],
  ] as const) {
    const mutation = sliceBetween(holder, startMarker, endMarker)
    assertNotIncludes(
      mutation,
      'NotifyCurrentWindowWebContentsChanged(',
      label + ' relies on TabStripModelObserver publication',
    )
    assertNotIncludes(mutation, 'TabOrderByEmbedder')
    assertNotIncludes(mutation, 'WriteTabOrderFallbackForEmbedder')
  }

  const closeTab = sliceBetween(
    holder,
    'void WebContentsHolder::DestroyImpl(',
    'void WebContentsHolder::FinishDeferredGuestTeardown(',
  )
  assertOrder(
    closeTab,
    [
      'FindTabStripModelsContainingWebContents(holder->web_contents());',
      'CHECK_EQ(tab_strip_models.size(), 1u)',
      'tab_strip_model->DetachTabAtForInsertion(model_index);',
      'holder->ParkOwningTabModel(std::move(detached_tab_model));',
      'MirrorTabStripModelStateToHolders(',
    ],
    'close detaches and parks the sole owning TabModel',
  )
  assertNotIncludes(closeTab, 'DetachedOwningTabModelsByHolderId')
  assertNotIncludes(closeTab, 'ReconcileLiveHolderTabsIntoModelForDestruction')

  const stashClose = sliceBetween(
    holder,
    'bool WebContentsHolder::StashForLiveRestoreClose(',
    'void WebContentsHolder::ResolveCloseRequest(',
  )
  assertOrder(
    stashClose,
    [
      'GetSupportedTabStripModelForEmbedder(old_embedder)',
      'Refusing live-restore stash without an authoritative',
      'tab_strip_model->DetachTabAtForInsertion(model_index);',
      'ParkOwningTabModel(std::move(detached_tab_model));',
      'CHECK(MirrorTabStripModelStateToHolders(',
    ],
    'live restore stash requires and parks the native owner',
  )
  assertNotIncludes(stashClose, 'RefreshUnsupportedLiveTabGroupSidecar')
  assertNotIncludes(stashClose, 'NotifyCurrentWindowWebContentsChanged(')

  const adopt = sliceBetween(
    holder,
    'bool WebContentsHolder::AdoptIntoEmbedder(',
    'bool WebContentsHolder::PromoteDetachedIntoEmbedder(',
  )
  assertIncludes(adopt, 'TryTransferHolderTabWithTabStripModel(')
  assertIncludes(adopt, 'Authoritative TabStripModel is required for adoption')
  assertNotIncludes(adopt, 'SetEmbedderWebContents(target_embedder)')
  assertNotIncludes(adopt, 'NotifyCurrentWindowWebContentsChanged(')

  const group = sliceBetween(
    holder,
    'bool WebContentsHolder::GroupTabs(',
    'bool WebContentsHolder::CreateEmptyTabGroup(',
  )
  assertIncludes(group, 'tab_strip_model->AddToGroupForRestore(')
  assertIncludes(group, 'MirrorTabStripModelGroupStateToHolders(')
  assertNotIncludes(group, 'NotifyCurrentWindowWebContentsChanged(')

  const ungroup = sliceBetween(
    holder,
    'bool WebContentsHolder::UngroupTabs(',
    'std::vector<WebContentsHolder::ExtensionTabGroupDetails>',
  )
  assertIncludes(ungroup, 'plan.tab_strip_model->RemoveFromGroup(plan.indices);')
  assertIncludes(ungroup, 'MirrorTabStripModelGroupStateToHolders(')
  assertNotIncludes(ungroup, 'NotifyCurrentWindowWebContentsChanged(')

  const moveGroup = sliceBetween(
    holder,
    'bool WebContentsHolder::MoveTabGroup(',
    'bool WebContentsHolder::DeleteTabGroup(',
  )
  const liveMove = sliceBetween(
    moveGroup,
    'if (auto native_group_id = TabStripGroupIdFromNativeGroupId(group_id))',
    'if (error_out)',
  )
  assertIncludes(liveMove, 'tab_strip_model->MoveGroupTo(')
  assertIncludes(liveMove, 'MirrorTabStripModelGroupStateToHolders(')
  assertNotIncludes(liveMove, 'NotifyCurrentWindowWebContentsChanged(')
  assertNotIncludes(liveMove, 'ScheduleCurrentWindowWebContentsChanged(')

  const deleteGroup = sliceBetween(
    holder,
    'bool WebContentsHolder::DeleteTabGroup(',
    'content::WebContents* WebContentsHolder::EmbedderForExtensionWindowId(',
  )
  const liveDelete = sliceBetween(
    deleteGroup,
    'if (!group_holders.empty()) {',
    'ElectronPersistentTabService::NotifyPreservedEmptyTabGroupDeleted(',
  )
  assertIncludes(liveDelete, 'tab_strip_model->RemoveFromGroup(model_indices);')
  assertIncludes(liveDelete, 'MirrorTabStripModelGroupStateToHolders(')
  assertNotIncludes(liveDelete, 'holder->SetGroupId(-1)')
  assertNotIncludes(liveDelete, 'NotifyCurrentWindowWebContentsChanged(')

  const crossWindowGroup = sliceBetween(
    holder,
    'bool WebContentsHolder::MoveTabGroupToEmbedder(',
    'bool WebContentsHolder::GroupExtensionTabs(',
  )
  assertIncludes(crossWindowGroup, 'Tab group move requires authoritative TabStripModels')
  assertIncludes(crossWindowGroup, 'source_model->DetachTabAtForInsertion(')
  assertIncludes(crossWindowGroup, 'target_model->AddToGroupForRestore(')
  assertNotIncludes(crossWindowGroup, 'SetEmbedderWebContents(target_embedder)')
  assertNotIncludes(crossWindowGroup, 'NotifyCurrentWindowWebContentsChanged(')

  const updateGroup = sliceBetween(
    holder,
    'bool WebContentsHolder::UpdateTabGroup(',
    'bool WebContentsHolder::UpdatePreservedEmptyTabGroup(',
  )
  assertIncludes(updateGroup, 'Live tab group has no authoritative TabStripModel')
  assertIncludes(
    updateGroup,
    'const bool should_notify_current_window_manually =\n      !live_tab_strip_model || requested_sol_metadata;',
  )

  const observer = sliceBetween(
    browserWindow,
    'void ElectronBrowserWindowInterface::ScheduleCurrentWindowModelObserverEmit()',
    'void ElectronBrowserWindowInterface::OnTabStripModelDestroyed(',
  )
  assertIncludes(observer, 'OnTabStripModelChanged(')
  assertIncludes(observer, 'OnTabPinnedStateChanged(')
  assertIncludes(observer, 'TabGroupedStateChanged(')
  assertIncludes(observer, 'OnTabGroupChanged(')
  assert.equal(
    countMatches(observer, /ScheduleCurrentWindowModelObserverEmit\(\);/g),
    4,
    'all native structural observer paths schedule canonical publication',
  )
})
test('manual current-window publication is limited to suppressed commits, visual updates and non-native state', () => {
  const holder = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc',
  )
  const service = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_service.cc',
  )

  const holderManualNotify = /WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged/g
  assert.equal(
    countMatches(holder, holderManualNotify),
    11,
    'holder manual publication taxonomy changed',
  )

  for (const [label, startMarker, endMarker, expectedCount] of [
    [
      'suppressed window-session restore commit',
      'WebContentsHolder::RestoreWindowSession(',
      'WebContentsHolder* WebContentsHolder::FromId(',
      2,
    ],
    [
      'legacy non-model destruction',
      'void WebContentsHolder::DestroyImpl(',
      'void WebContentsHolder::FinishDeferredGuestTeardown(',
      1,
    ],
    [
      'durable empty project creation',
      'bool WebContentsHolder::CreateEmptyTabGroup(',
      'bool WebContentsHolder::UngroupTabs(',
      1,
    ],
    [
      'live metadata, accepted visual or empty-group update',
      'bool WebContentsHolder::UpdateTabGroup(',
      'bool WebContentsHolder::UpdatePreservedEmptyTabGroup(',
      1,
    ],
    [
      'preserved empty update',
      'bool WebContentsHolder::UpdatePreservedEmptyTabGroup(',
      'bool WebContentsHolder::DeletePreservedEmptyTabGroupProjection(',
      1,
    ],
    [
      'preserved empty deletion',
      'bool WebContentsHolder::DeletePreservedEmptyTabGroupProjection(',
      'bool WebContentsHolder::MoveTabGroup(',
      1,
    ],
    [
      'preserved empty move',
      'bool WebContentsHolder::MoveTabGroup(',
      'bool WebContentsHolder::DeleteTabGroup(',
      1,
    ],
    [
      'preserved empty delete through public group API',
      'bool WebContentsHolder::DeleteTabGroup(',
      'content::WebContents* WebContentsHolder::EmbedderForExtensionWindowId(',
      1,
    ],
    [
      'surface presentation state',
      'bool WebContentsHolder::SetSurfaceHosted(',
      'void WebContentsHolder::DestroyAll()',
      1,
    ],
    [
      'suppressed popup insertion commit',
      'content::WebContents* WebContentsHolder::AddNewContents(',
      'void WebContentsHolder::InitiatePreview(',
      1,
    ],
  ] as const) {
    assert.equal(
      countMatches(sliceBetween(holder, startMarker, endMarker), holderManualNotify),
      expectedCount,
      label,
    )
  }

  for (const [label, startMarker, endMarker] of [
    [
      'ordinary create',
      'int32_t WebContentsHolder::Create(',
      'void WebContentsHolder::NotifyMediaCaptureStateChanged(',
    ],
    [
      'native adoption',
      'bool WebContentsHolder::AdoptIntoEmbedder(',
      'bool WebContentsHolder::PromoteDetachedIntoEmbedder(',
    ],
    [
      'native ungroup',
      'bool WebContentsHolder::UngroupTabs(',
      'std::vector<WebContentsHolder::ExtensionTabGroupDetails>',
    ],
    [
      'native cross-window group move',
      'bool WebContentsHolder::MoveTabGroupToEmbedder(',
      'bool WebContentsHolder::GroupExtensionTabs(',
    ],
    [
      'native live-restore close',
      'bool WebContentsHolder::StashForLiveRestoreClose(',
      'void WebContentsHolder::ResolveCloseRequest(',
    ],
    [
      'native print-preview insertion',
      'bool WebContentsHolder::OpenPrintPreview(',
      'void WebContentsHolder::PrintOpenPreview(',
    ],
  ] as const) {
    assert.equal(
      countMatches(sliceBetween(holder, startMarker, endMarker), holderManualNotify),
      0,
      label + ' is observer-covered',
    )
  }

  const createMany = sliceBetween(
    service,
    'void WebContentsServiceImpl::CreateMany(',
    'void WebContentsServiceImpl::AddRef(',
  )
  assertOrder(
    createMany,
    [
      'create_params->suppress_current_window_notification = true;',
      'if (should_notify_current_window && embedder_web_contents) {',
      'WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged(',
    ],
    'suppressed CreateMany publishes one aggregate commit',
  )
})
test('workspace-owned pinned tab commits fail closed instead of applying local fallback state', () => {
  const workspaceModel = readWorkspaceFile(
    'radius/src/renderer/features/tabs/workspace/tab-workspace-model.ts',
  )
  const setPinned = sliceBetween(
    workspaceModel,
    '  setTabPinned(',
    '  /**\n   * Stage-B write-through: pin or unpin a workspace group.',
  )

  assert.match(setPinned, /nativeResult = this\.native\.applyTransaction\(/)
  assert.match(setPinned, /expectedRevision: options\.expectedRevision \?\? before\.nativeRevision/)
  assert.match(
    setPinned,
    /catch \(error\) \{\s*console\.warn\('\[workspace-model\] failed to update native pinned tab state', error\)\s*return null\s*\}/,
  )
  assert.match(setPinned, /this\.foldNativeCommit\(/)
  assert.match(setPinned, /splits = orderTabSlotsByTabIds\(before\.splits, nativeResult\.snapshot\.ids\)/)
  assert.doesNotMatch(setPinned, /manager\.updateObservedState/)
})
