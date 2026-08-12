import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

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
    'sol/src/renderer/features/tabs/hooks/use-contentview-runtime.ts',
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
    'const savedProjectGroupSyncSignaturesRef',
  )
  assertIncludes(groupFold, 'const previous = workspaceModel.getLatest().groups as TabGroup[]')
  assertIncludes(groupFold, 'workspaceModel.foldWorkspaceChange(')
})

test('callback-style performTabTransaction compatibility surface is deleted', () => {
  const forkRenderer = readWorkspaceFile(
    'electron-dev/src/electron/lib/renderer/web-contents/web-contents.ts',
  )
  const solGlobals = readWorkspaceFile('sol/src/renderer/global.d.ts')
  const popupMock = readWorkspaceFile('sol/test/tabs/tab-manager-popups.test.ts')
  assertNotIncludes(forkRenderer, 'performTabTransaction')
  assertNotIncludes(solGlobals, 'performTabTransaction')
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
  const runtime = readWorkspaceFile(
    'sol/src/renderer/features/tabs/hooks/use-contentview-runtime.ts',
  )
  const save = sliceBetween(
    runtime,
    'const saveCurrentTabSessionSnapshot = React.useCallback(',
    'const scheduleTabSessionSnapshotSave = React.useCallback(',
  )

  assert.match(save, /getWebContentsNamespace\(\)\.getCurrentWindowSnapshot/)
  assert.match(save, /new Map\(nativeSnapshot\.handles\.map/)
  assert.match(save, /navigationHistorySnapshotForWebContents\(nativeHandle\)/)
  assertOrder(
    save,
    [
      'getWebContentsNamespace().getCurrentWindowSnapshot(',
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
  const solRuntime = readWorkspaceFile(
    'sol/src/renderer/features/tabs/hooks/use-contentview-runtime.ts',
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

  const switchTab = sliceBetween(
    solRuntime,
    'const switchTab = React.useCallback(',
    'const recentlyClosedTabRequestForHandle = React.useCallback(',
  )
  assertIncludes(switchTab, 'if (activation.activeTabId !== tabId)')
  assertIncludes(switchTab, 'acceptedNativeTabRevisionRef.current = Math.max(')
  assertNotIncludes(switchTab, 'pendingNativeActivationAckRef')
  assertNotIncludes(switchTab, 'foldNativeActivationAck')
  assertOrder(
    switchTab,
    [
      'const projectedBrowserState = browserStateWithProjectedActiveTab(',
      'browserDebugRef.current = projectedBrowserState',
      'unstable_batchedUpdates(() => {',
      'setBrowser(projectedBrowserState)',
    ],
    'optimistic activation updates the synchronous snapshot comparison before React commits',
  )
  assert.match(
    switchTab,
    /unstable_batchedUpdates\(\(\) => \{\s*activeContentViewRegistry\.setActiveCellId\(nextLayout\.focusedCellId,\s*\{\s*deferNotificationUntilBound: true,\s*\}\)[\s\S]*?stageActiveTabCursor\(tabId\)[\s\S]*?foldWorkspaceSplits\(nextLayout\)/,
  )
  assertIncludes(switchTab, 'Native activation focuses the corresponding layout cell')
  assertNotIncludes(switchTab, 'setNativeTabLayoutSnapshot(')
  assertNotIncludes(switchTab, 'reconcileNativeWindowHandles(activation.snapshot.ids, activation.snapshot)')
  assertNotIncludes(switchTab, 'activation.snapshot.revision')

  const activeStateObserver = sliceBetween(
    solRuntime,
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
      'const currentBrowser = browserDebugRef.current',
      'if (!currentSummaryChanged && !currentTabChanged) {',
      "recordBenchmarkEvent('activeWebContents.observeState.unchangedSkipped'",
      'setBrowser((prev) =>',
    ],
    'unchanged active-state observer fence',
  )

  const currentWindowObserver = sliceBetween(
    solRuntime,
    'return getWebContentsNamespace().onCurrentWindowChanged((webContentsIds, details) => {',
    'let reconcileScheduled = false',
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
    solRuntime,
    'let reconcileScheduled = false',
    'return getWebContentsNamespace().onCurrentWindowLayoutChanged',
  )
  assertIncludes(snapshotObserver, 'const lastFoldedRevision = foldedNativeSnapshotRevisionRef.current')
  assertIncludes(snapshotObserver, 'snapshot.revision <= lastFoldedRevision')
  assertIncludes(snapshotObserver, "recordBenchmarkEvent('nativeWindowSnapshot.alreadyFoldedSkipped'")
  assertNotIncludes(snapshotObserver, 'acceptedIdsEcho')
  assertNotIncludes(snapshotObserver, 'solAuthoredConfirmation')
  assertIncludes(snapshotObserver, 'const projectionUnchanged =')
  assertIncludes(snapshotObserver, 'const structuralProjectionMatches =')
  assertIncludes(snapshotObserver, 'orderedNumberListsEqual(snapshot.ids, currentIds)')
  assertIncludes(snapshotObserver, 'tabSlotsStateEqual(tabSlotsRef.current, projectedLayout)')
  assertIncludes(snapshotObserver, 'areTabGroupsEqual(tabGroupsRef.current, projectedGroups)')
  assertIncludes(snapshotObserver, 'pinnedProjectionMatches')
  assertIncludes(snapshotObserver, 'activeContentViewCellMatches')
  assertIncludes(snapshotObserver, 'manager.foldNativeSnapshotStates(snapshot.states)')
  assertIncludes(snapshotObserver, "recordBenchmarkEvent('nativeWindowSnapshot.canonicalLifecycleFolded'")
  assertIncludes(snapshotObserver, "recordBenchmarkEvent('nativeWindowSnapshot.projectionUnchangedFolded'")
  assertIncludes(snapshotObserver, 'window.queueMicrotask(() => {')
  assertIncludes(snapshotObserver, "recordBenchmarkDuration('nativeWindowSnapshot.reconcileMicrotaskDelay'")
  assertNotIncludes(snapshotObserver, 'window.setTimeout(')

  const nativeSnapshotFold = sliceBetween(
    solRuntime,
    'const reconcileNativeWindowHandles = React.useCallback(',
    'return getWebContentsNamespace().onCurrentWindowChanged',
  )
  assertIncludes(nativeSnapshotFold, 'const nativeGroups = nativeSnapshot?.groups ?? getNativeTabGroups')
  assertIncludes(nativeSnapshotFold, 'buildTabGroupsFromNativeSnapshots(nativeSnapshots, nativeGroups, prev)')
  assertIncludes(nativeSnapshotFold, 'tabSlotsStateEqual(tabSlotsRef.current, nextReconciledLayout)')
  assertIncludes(nativeSnapshotFold, 'manager.foldNativeSnapshotStates(')
  assertIncludes(nativeSnapshotFold, 'const snapshotActiveTabId = nativeSnapshot?.activeTabId')
  assertIncludes(nativeSnapshotFold, 'eligibleAsNativeActive(snapshotActiveTabId)')
  assertIncludes(nativeSnapshotFold, 'nextActiveId = null')
  assertNotIncludes(nativeSnapshotFold, 'nextActiveId = reconciledIds[0]')
  assertNotIncludes(nativeSnapshotFold, '{ notify: false }')
  assertIncludes(nativeSnapshotFold, 'activeContentViewRegistry.setActiveCellId(reconciledLayout.focusedCellId')
  assertIncludes(nativeSnapshotFold, 'const layoutChanged = reconciledLayout !== tabSlotsRef.current')
  assertIncludes(nativeSnapshotFold, 'foldedNativeSnapshotRevisionRef.current = Math.max(')
  assertNotIncludes(solRuntime, "const browserTabIdentityKey = browser.tabs.map((tab) => tab.tabId).join(',')")
})

test('central current-window emitter preserves Sol payload shape and cancels observer echoes', () => {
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
      '/*increment_revision=*/true',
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
    'sol/src/renderer/features/tabs/context/tabs-context.tsx',
  )
  const frameSession = readWorkspaceFile(
    'sol/src/renderer/features/shell/hooks/use-browser-shell-frame-session.ts',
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
  assertIncludes(singleClose, 'ScheduleCompactMutationCanonicalSnapshot(embedder, cause_json)')
  assertIncludes(singleClose, 'result.closed = closed;')

  const singleCloseReply = sliceBetween(
    service,
    'void WebContentsServiceImpl::CloseFastIfNoBeforeUnload(',
    'void WebContentsServiceImpl::CloseTabsFastIfNoBeforeUnload(',
  )
  assertIncludes(singleCloseReply, 'CommitFastCurrentWindowTabClose(')
  assertNotIncludes(singleCloseReply, 'EmitCurrentWindowWebContentsChanged(')

  const multiClose = sliceBetween(
    service,
    'void WebContentsServiceImpl::CloseTabsFastIfNoBeforeUnload(',
    'void WebContentsServiceImpl::AdoptIntoCurrentWindow(',
  )
  assertIncludes(multiClose, 'if (!closed_wc_ids.empty())')
  assertIncludes(multiClose, 'ScheduleCompactMutationCanonicalSnapshot(embedder, cause_json)')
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

test('promote replies are payload-only when native model observers cover insertion', () => {
  const holder = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc',
  )
  const service = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_service.cc',
  )
  const renderer = readWorkspaceFile(
    'electron-dev/src/electron/lib/renderer/web-contents/web-contents.ts',
  )

  const singleHolderPromote = sliceBetween(
    holder,
    'bool WebContentsHolder::PromoteDetachedIntoEmbedder(',
    'bool WebContentsHolder::PromoteDetachedManyIntoEmbedder(',
  )
  assertIncludes(singleHolderPromote, 'if (observer_covered_out)\n    *observer_covered_out = false;')
  const singleHolderModelPromote = sliceBetween(
    singleHolderPromote,
    'if (TryTransferHolderTabWithTabStripModel(',
    'if (model_transfer.attempted) {',
  )
  assertOrder(
    singleHolderModelPromote,
    [
      'if (observer_covered_out)',
      '*observer_covered_out = !suppress_current_window_notifications;',
      'return true;',
    ],
    'single model-backed promote observer coverage flag',
  )

  const multiHolderPromote = sliceBetween(
    holder,
    'bool WebContentsHolder::PromoteDetachedManyIntoEmbedder(',
    'bool WebContentsHolder::MoveToIndex(int32_t wc_id, int32_t to_index)',
  )
  assertIncludes(multiHolderPromote, 'if (observer_covered_out)\n    *observer_covered_out = false;')
  const multiHolderModelPromote = sliceBetween(
    multiHolderPromote,
    'if (holders_have_supported_model_state) {',
    'auto& target_order = TabOrderByEmbedder()[target_embedder];',
  )
  assertOrder(
    multiHolderModelPromote,
    [
      'if (!TryTransferHolderTabWithTabStripModel(',
      'if (observer_covered_out)',
      '*observer_covered_out = true;',
      'return true;',
    ],
    'batch model-backed promote observer coverage flag',
  )

  const singlePromoteCommit = sliceBetween(
    service,
    'WebContentsServiceImpl::CommitPromoteDetachedCurrentWindowTab(',
    'void WebContentsServiceImpl::PromoteToCurrentWindow(',
  )
  assertOrder(
    singlePromoteCommit,
    [
      'bool observer_covered = false;',
      '&observer_covered,',
      '/*suppress_current_window_notifications=*/true',
      'if (!observer_covered) {',
      'NotifyCurrentWindowTabMutationAck(',
      'NotifyCurrentWindowWebContentsChanged(',
    ],
    'shared single promote commit emits a compact create acknowledgement before deferred canonical publication',
  )

  const singleServicePromote = sliceBetween(
    service,
    'void WebContentsServiceImpl::PromoteToCurrentWindow(',
    'void WebContentsServiceImpl::PromoteManyToCurrentWindow(',
  )
  assertOrder(
    singleServicePromote,
    [
      'CommitPromoteDetachedCurrentWindowTab(',
      'wc_ids = WebContentsHolder::GetIdsForEmbedder(embedder);',
      'layout_json = WebContentsHolder::PeekTabLayoutJsonForEmbedder(',
    ],
    'renderer single promote delegates to the shared atomic commit before returning payload state',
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
      'CurrentWindowLayoutReadMode::kPeekOnly',
      'AssignCurrentWindowWebContentsPayloadOutputs(',
    ],
    'batch promote fallback emit and observer-covered reply-only payload',
  )

  const createActiveTab = sliceBetween(
    renderer,
    'async createActiveTab(',
    'adoptTabsIntoCurrentWindow(',
  )
  assertIncludes(createActiveTab, '? readCurrentWindowStateIds(promoted.state)')
  assertIncludes(createActiveTab, '? createCurrentWindowReplySnapshot(promoted.state, tab, cause)')
  assertNotIncludes(createActiveTab, 'dispatchCurrentWindowStateIds(promoted.state, cause)')
  assertNotIncludes(createActiveTab, 'emitCurrentWindowStateSnapshot(promoted.state, tab, cause)')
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
    '  setTabPinned(tab: WebContentsRef, pinned: boolean',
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
    '  setTabPinned(tab: WebContentsRef, pinned: boolean',
    '  getTabGroups(anchor?: WebContentsRef): WebContentsTabGroup[] {',
  )
  assertOrder(
    setPinned,
    [
      'const shouldApplyPlacement = !options.preserveOrder && placement !== undefined;',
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
      'if (!seen.add(id)) {',
      "throw new Error('Pinned tab order contains a duplicate tab');",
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
      'const handle = webContents.fromId(wcId, {',
      'webContents.setTabLayout(layout, handles[0]);',
      'snapshot: createCurrentWindowSnapshot(handles[0] ?? undefined),',
    ],
    'restore applies renderer layout after native restore, so the transaction commit remains the coalescing boundary',
  )
})

test('Sol tab transactions mirror accepted native snapshots', () => {
  const tabManager = readWorkspaceFile('sol/src/renderer/features/tabs/runtime/tab-manager.ts')
  const contentviewRuntime = readWorkspaceFile(
    'sol/src/renderer/features/tabs/hooks/use-contentview-runtime.ts',
  )
  const workspaceModel = readWorkspaceFile(
    'sol/src/renderer/features/tabs/workspace/tab-workspace-model.ts',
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
    contentviewRuntime,
    '  const applyNativeTabTransactionAndSync = React.useCallback((',
    '  const setSplitSizes = React.useCallback(',
  )
  assertOrder(
    runtimeTransaction,
    [
      'const result = getWebContentsNamespace().applyTabTransaction({',
      'foldCommittedNativeSnapshotRef.current(result.snapshot)',
      'acceptedNativeTabRevisionRef.current = Math.max(',
      'return result',
    ],
    'runtime transaction helper folds the complete snapshot before accepting its revision',
  )
  assertNotIncludes(
    runtimeTransaction,
    'manager.syncLocalOrderFromNative()',
    'runtime transaction helper must not reread current-window order after the native transaction',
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
      'acceptedNativeTabRevisionRef.current = Math.max(',
      'acceptedNativeLayoutRevisionRef.current = Math.max(',
    ],
    'all Sol-authored native transactions fold before advancing acknowledgement fences',
  )
  assertNotIncludes(acceptedTransaction, 'foldedNativeSnapshotRevisionRef.current')

  const refreshTabPresentation = sliceBetween(
    contentviewRuntime,
    '  const refreshTabPresentation = React.useCallback(',
    '  const refreshTabPresentationRef = React.useRef(refreshTabPresentation)',
  )
  assertIncludes(refreshTabPresentation, 'const workspace = workspaceModel.getLatest()')
  assertIncludes(refreshTabPresentation, 'const displayIds = workspace.displayTabIds')
  assertIncludes(refreshTabPresentation, 'const currentActiveId = workspace.activeTabId')
  assertNotIncludes(refreshTabPresentation, 'displayIds[0]')
  assertNotIncludes(refreshTabPresentation, 'tabStripStore')
  assertNotIncludes(contentviewRuntime, 'function nativeTabStripIds(')
  assertNotIncludes(contentviewRuntime, 'unionNativeSnapshotIdsWithManagerOrder')
  assertNotIncludes(refreshTabPresentation, 'tabSlotsFromTabIds(')
  assertNotIncludes(refreshTabPresentation, 'setTabSlots(')
  assertNotIncludes(refreshTabPresentation, 'setActiveTabId(')
  assertNotIncludes(refreshTabPresentation, 'setPinnedTabIds(')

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
  assertOrder(
    runtimeSetPinned,
    [
      'result = applyNativeTabTransactionAndSync({',
      'if (pinned) {',
      'const committedPinnedTabIds = pinnedTabIdsFromNativeSnapshot(result.snapshot)',
      'pinnedTabIdSetRef.current = new Set(committedPinnedTabIds)',
      'refreshTabPresentation({}, undefined, { nativeSnapshot: result.snapshot })',
    ],
    'runtime setTabPinned renders committed native snapshot order',
  )
  assertNotIncludes(
    runtimeSetPinned,
    'setPinnedTabIds(requestedPinnedTabIds)',
    'runtime setTabPinned must not render the requested order before native accepts it',
  )

  // Stage-B write-through: the drag commit's native phase lives in the
  // workspace model.
  const workspaceModelSource = readWorkspaceFile(
    'sol/src/renderer/features/tabs/workspace/tab-workspace-model.ts',
  )
  const sidebarJoin = sliceBetween(
    workspaceModelSource,
    "label: 'workspace.sidebar-slot.join-group'",
    "label: 'workspace.sidebar-slot.ungroup-tabs'",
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
    '  const moveTabToSidebarSlot = React.useCallback(',
    '  const captureActiveTab = React.useCallback(',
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
    'sidebar group join mirrors Sol-only groups into native before rendering native snapshot',
  )

  assertNotIncludes(
    contentviewRuntime,
    'reorderManagerToTabIds',
    'runtime drag/group paths must not retain a local manager reorder fallback',
  )
  assertNotIncludes(
    contentviewRuntime,
    'Product-only group (no native group id): local reorder only.',
    'Sol-only groups must be mirrored to native before drag/drop instead of locally reordered',
  )

  const runtimeGroupReorder = sliceBetween(
    contentviewRuntime,
    '  const reorderTabGroup = React.useCallback(',
    '  const moveTabToSidebarSlot = React.useCallback(',
  )
  // Stage-B write-through: the workspace model owns placement (lazy native
  // materialization + the block move); the delegate renders slots only from
  // the committed native order it returns.
  assertOrder(
    runtimeGroupReorder,
    [
      'const committed = model.reorderGroup(groupId, newIndex, options)',
      'orderTabSlotsByTabIds(',
      'committed.committedOrderedTabIds',
      'committed.committedSnapshot ? { nativeSnapshot: committed.committedSnapshot } : {}',
    ],
    'runtime group reorder mirrors missing native group and renders committed native order',
  )

  const runtimeAddToGroup = sliceBetween(
    contentviewRuntime,
    '  const addTabToGroup = React.useCallback(',
    '  const addTabToGroupRight = React.useCallback(',
  )
  // Stage-B write-through: the workspace model owns membership (lazy native
  // materialization + the groupTabs transaction); the delegate orders
  // rendered slots only from the committed native order it returns.
  assertOrder(
    runtimeAddToGroup,
    [
      'const committed = model.addTabToGroup(tabId, groupId, tabIndex, options)',
      'orderTabSlotsByTabIds(',
      'committed.committedOrderedTabIds',
      'refreshTabPresentation(',
    ],
    'addTabToGroup waits for native grouping before ordering rendered slots',
  )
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
  assertIncludes(applyTransaction, 'const preparedCreateSplit = prepareDetachedCreateSplitTransaction(operations);')
  assertIncludes(applyTransaction, 'const nativePlan = compileNativeTabStripTransactionPlan(executableOperations);')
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

test('model-first current-window mutations narrow observer-covered manual notifications', () => {
  const holder = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc',
  )
  const browserWindow = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/browser_window/electron_browser_window_interface.cc',
  )
  const browserWindowApi = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_browser_window.cc',
  )
  const webContentsService = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_service.cc',
  )
  const extensionTabsApi = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/extensions/api/tabs/tabs_api.cc',
  )
  const rendererWebContents = readWorkspaceFile(
    'electron-dev/src/electron/lib/renderer/web-contents/web-contents.ts',
  )

  const moveTab = sliceBetween(
    holder,
    'bool WebContentsHolder::MoveToIndexWithTabStripModel(',
    'bool WebContentsHolder::SetPinnedWithTabStripModel(',
  )
  assertOrder(
    moveTab,
    [
      'tab_strip_model->MoveWebContentsAt(',
      'MirrorTabStripModelStateToHolders(',
    ],
    'model-first tab move',
  )
  assertNotIncludes(moveTab, 'WriteTabOrderFallbackForEmbedder(embedder,')
  assertNotIncludes(
    moveTab,
    'GetTabGroupForTab(from_index)',
    'model-first tab move should let Chrome TabStripModel own grouped tab moves',
  )
  assertNotIncludes(
    moveTab,
    'WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged(embedder);',
    'model-first tab move should rely on TabStripModelObserver',
  )

  const pinTab = sliceBetween(
    holder,
    'bool WebContentsHolder::SetPinnedWithTabStripModel(',
    'bool WebContentsHolder::ActivateWithTabStripModel(',
  )
  assertOrder(
    pinTab,
    [
      'tab_strip_model->SetTabPinned(from_index, pinned);',
      'MirrorTabStripModelStateToHolders(',
    ],
    'model-first tab pin',
  )
  assertNotIncludes(pinTab, 'WriteTabOrderFallbackForEmbedder(embedder,')
  assertNotIncludes(
    pinTab,
    'WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged(embedder);',
    'model-first tab pin should rely on TabStripModelObserver',
  )

  const serviceMove = sliceBetween(
    webContentsService,
    'void WebContentsServiceImpl::MoveToIndex(',
    'void WebContentsServiceImpl::SetPinned(',
  )
  assertIncludes(serviceMove, 'WebContentsHolder::MoveToIndexWithTabStripModel(wc_id, to_index)')
  assert.equal(
    countMatches(serviceMove, /NotifyCurrentWindowWebContentsChanged\(GetEmbedderWebContents\(\)\)/g),
    2,
    'renderer move entry points publish one authoritative snapshot and cancel their queued observer echo',
  )
  assertNotIncludes(
    serviceMove,
    'WebContentsHolder::MoveToIndex(wc_id, to_index)',
    'renderer moveToIndex must fail instead of falling back to holder order',
  )

  const servicePin = sliceBetween(
    webContentsService,
    'void WebContentsServiceImpl::SetPinned(',
    'void WebContentsServiceImpl::SetHighlighted(',
  )
  assertIncludes(servicePin, 'WebContentsHolder::SetPinnedWithTabStripModel(wc_id, pinned)')
  assertNotIncludes(
    servicePin,
    'holder->SetPinned(pinned)',
    'renderer setPinned must fail instead of falling back to holder pin state',
  )

  const browserWindowMoveTab = sliceBetween(
    browserWindowApi,
    'v8::Local<v8::Value> BrowserWindow::MoveBrowserTab(',
    'v8::Local<v8::Value> BrowserWindow::SetBrowserTabPinned(',
  )
  assertIncludes(browserWindowMoveTab, 'WebContentsHolder::MoveToIndexWithTabStripModel(*holder_id, to_index)')
  assertIncludes(browserWindowMoveTab, 'return v8::Null(isolate);')
  assertNotIncludes(
    browserWindowMoveTab,
    'WebContentsHolder::MoveToIndex(*holder_id, to_index)',
    'BrowserWindow tab moves must fail instead of falling back to holder order',
  )

  const browserWindowPinTab = sliceBetween(
    browserWindowApi,
    'v8::Local<v8::Value> BrowserWindow::SetBrowserTabPinned(',
    'v8::Local<v8::Value> BrowserWindow::SetBrowserTabHighlighted(',
  )
  assertIncludes(browserWindowPinTab, 'WebContentsHolder::SetPinnedWithTabStripModel(*holder_id, pinned)')
  assertIncludes(browserWindowPinTab, 'return v8::Null(isolate);')
  assertNotIncludes(
    browserWindowPinTab,
    'holder->SetPinned(pinned)',
    'BrowserWindow tab pinning must fail instead of falling back to holder pin state',
  )

  const browserInterfaceMoveTab = sliceBetween(
    browserWindow,
    'void ElectronBrowserWindowInterface::MoveTab(',
    'void ElectronBrowserWindowInterface::CloseTab(',
  )
  assertIncludes(browserInterfaceMoveTab, 'WebContentsHolder::MoveToIndexWithTabStripModel(holder->wc_id(), index)')
  assertNotIncludes(
    browserInterfaceMoveTab,
    'WebContentsHolder::MoveToIndex(holder->wc_id(), index)',
    'BrowserWindowInterface tab moves must fail instead of falling back to holder order',
  )

  const activateTab = sliceBetween(
    holder,
    'bool WebContentsHolder::ActivateWithTabStripModel(',
    'bool WebContentsHolder::SetSelectionWithTabStripModel(',
  )
  assertOrder(
    activateTab,
    [
      'tab_strip_model->ActivateTabAt(target_index);',
      'GetTabStripSelectionSnapshotForEmbedder(embedder)',
      'const bool selected =',
      'ApplyTabStripModelSelectionSideEffects(',
      'selected, selection_snapshot->active_wc_id == candidate_wc_id',
    ],
    'model-first tab activation',
  )
  assertNotIncludes(
    activateTab,
    'WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged(embedder);',
    'model-first tab activation should rely on TabStripModelObserver',
  )
  assertNotIncludes(
    activateTab,
    'model_selection_changed',
    'model-first tab activation should not keep stale-holder notification bookkeeping',
  )
  assertNotIncludes(
    activateTab,
    'mirrored_holder_state_changed',
    'model-first tab activation should not notify for holder-only selection side effects',
  )

  const selectTabs = sliceBetween(
    holder,
    'bool WebContentsHolder::SetSelectionWithTabStripModel(',
    'std::vector<int32_t>& WebContentsHolder::ReconcileTabOrderForEmbedder(',
  )
  assertOrder(
    selectTabs,
    [
      'tab_strip_model->SetSelectionFromModel(selection_model);',
      'GetTabStripSelectionSnapshotForEmbedder(embedder)',
      'const bool selected =',
      'ApplyTabStripModelSelectionSideEffects(',
      'selected, selection_snapshot->active_wc_id == candidate_wc_id',
    ],
    'model-first tab selection',
  )
  assertNotIncludes(
    selectTabs,
    'WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged(embedder);',
    'model-first tab selection should rely on TabStripModelObserver',
  )
  assertNotIncludes(
    selectTabs,
    'model_selection_changed',
    'model-first tab selection should not keep stale-holder notification bookkeeping',
  )
  assertNotIncludes(
    selectTabs,
    'mirrored_holder_state_changed',
    'model-first tab selection should not notify for holder-only selection side effects',
  )

  const browserTabStateChanged = sliceBetween(
    rendererWebContents,
    "case 'browser-tab-state-changed':",
    "case 'devtools-opened':",
  )
  assert.match(
    browserTabStateChanged,
    /if \(typeof event\.needsAttention === 'boolean' && event\.needsAttention !== this\._state\.needsAttention\) \{[\s\S]*this\._state\.needsAttention = event\.needsAttention;[\s\S]*stateChanged = true;/,
  )

  const tabsHighlight = sliceBetween(
    extensionTabsApi,
    'ExtensionFunction::ResponseAction TabsHighlightFunction::Run()',
    'ExtensionFunction::ResponseAction TabsUpdateFunction::Run()',
  )
  assertOrder(
    tabsHighlight,
    [
      'TabListInterface::From(browser_window)',
      'std::set<::tabs::TabHandle> highlighted_tabs;',
      'highlighted_tabs.insert(tab->GetHandle());',
      'tab_list->HighlightTabs(tab_to_activate->GetHandle(), highlighted_tabs);',
    ],
    'extension tabs.highlight multi-selection entry',
  )

  const tabListHighlight = sliceBetween(
    browserWindow,
    'void ElectronTabListInterface::HighlightTabs(',
    'void ElectronTabListInterface::NotifyTabGroupCreated(',
  )
  assertOrder(
    tabListHighlight,
    [
      'if (!SetHighlightedTabsWithTabStripModel(tab_to_activate, tabs))',
      'SetHighlightedTabsWithFallback(tab_to_activate, tabs);',
      'NotifyTabsHighlighted();',
      'std::set<int32_t> selected_wc_ids;',
      'selected_wc_ids.insert(holder->wc_id());',
      'return WebContentsHolder::SetSelectionWithTabStripModel(',
    ],
    'extension tabs.highlight model-first selection path',
  )
  assertOrder(
    tabListHighlight,
    [
      'if (tab_info && tab->IsSelected())',
      'highlighted_tab_ids.push_back(tab_info->tab_id);',
      'ElectronExtensionTabEventRouter::NotifyTabsHighlighted(',
    ],
    'extension tabs.highlight event reads canonical selected state',
  )

  const closeTab = sliceBetween(
    holder,
    'void WebContentsHolder::DestroyImpl(',
    'void WebContentsHolder::FinishDeferredGuestTeardown(',
  )
  const modelCloseTab = sliceBetween(
    closeTab,
    'if (old_embedder) {',
    'for (auto& [candidate_id, candidate] : Registry())',
  )
  assertOrder(
    modelCloseTab,
    [
      'FindTabStripModelsContainingWebContents(holder->web_contents());',
      'CHECK_LE(tab_strip_models.size(), 1u);',
      'tab_strip_model->DetachTabAtForInsertion(model_index);',
      'DetachedOwningTabModelsByHolderId()[wc_id] =',
      'detached_from_tab_strip_model = true;',
      'ReconcileLiveHolderTabsIntoModelForDestruction(',
      'MirrorTabStripModelStateToHolders(',
    ],
    'model-first tab close',
  )
  assertNotIncludes(
    modelCloseTab,
    'WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged(old_embedder);',
    'model-first tab close should rely on TabStripModelObserver',
  )
  assertOrder(
    closeTab,
    [
      'if (was_highlighted && !detached_from_tab_strip_model) {',
      'if (notify_current_window && !detached_from_tab_strip_model)',
      'WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged(old_embedder);',
    ],
    'holder fallback tab close still emits manually',
  )

  const stashClose = sliceBetween(
    holder,
    'bool WebContentsHolder::StashForLiveRestoreClose(',
    'void WebContentsHolder::ResolveCloseRequest(',
  )
  assertOrder(
    stashClose,
    [
      'auto detached_tab_model =',
      'MirrorTabStripModelStateToHolders(',
      'detached_from_tab_strip_model = true;',
    ],
    'model-first live-restore close stash',
  )
  assertOrder(
    stashClose,
    [
      'if (was_highlighted && !detached_from_tab_strip_model) {',
      'if (notify_current_window && !detached_from_tab_strip_model)',
      'WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged(old_embedder);',
    ],
    'holder fallback live-restore close stash still emits manually',
  )

  const adoptIntoEmbedder = sliceBetween(
    holder,
    'bool WebContentsHolder::AdoptIntoEmbedder(',
    'bool WebContentsHolder::PromoteDetachedIntoEmbedder(',
  )
  const modelAdoptIntoEmbedder = sliceBetween(
    adoptIntoEmbedder,
    'if (TryTransferHolderTabWithTabStripModel(',
    'if (model_transfer.attempted)',
  )
  assertOrder(
    modelAdoptIntoEmbedder,
    [
      'TryTransferHolderTabWithTabStripModel(',
      'PruneEmptyTabGroups();',
      'holder->PushBrowserTabState();',
      'return true;',
    ],
    'model-first tab adoption/transfer',
  )
  // The model transfer can run under a notification-suppression scope where
  // the observer's debounced emission is dropped rather than deferred, so the
  // transfer branch owns its notification (runtime-proven 2026-08-11: adopt
  // of a detached tab mutated the strip with zero events). The service-layer
  // AdoptIntoCurrentWindow wrapper no longer re-notifies.
  assertOrder(
    modelAdoptIntoEmbedder,
    [
      'holder->PushBrowserTabState();',
      'NotifyCurrentWindowWebContentsChanged(\n          target_embedder);',
      'NotifyCurrentWindowWebContentsChanged(\n            model_transfer.source_embedder);',
      'return true;',
    ],
    'model-first tab adoption/transfer owns its current-window notification',
  )
  const holderAdoptIntoEmbedder = sliceBetween(
    adoptIntoEmbedder,
    'if (old_embedder && (!already_owned_by_embedder || to_index >= 0)) {',
    'return true;',
  )
  assertOrder(
    holderAdoptIntoEmbedder,
    [
      'holder->SetEmbedderWebContents(target_embedder);',
      'holder->PushBrowserTabState();',
      'WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged(',
      'if (changed_window)',
      'WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged(old_embedder);',
    ],
    'holder fallback tab adoption/transfer still emits manually',
  )

  const groupTabs = sliceBetween(
    holder,
    'bool WebContentsHolder::GroupTabs(',
    'bool WebContentsHolder::CreateEmptyTabGroup(',
  )
  const nativeGroupTabs = sliceBetween(
    groupTabs,
    'tab_strip_model->AddToGroupForRestore(model_indices,',
    'for (auto* holder : holders) {\n    if (holder->pinned())',
  )
  assertOrder(
    nativeGroupTabs,
    [
      'MirrorTabStripModelGroupStateToHolders(',
      'return true;',
    ],
    'model-first tab grouping',
  )
  assertNotIncludes(
    nativeGroupTabs,
    'WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged(embedder);',
    'model-first tab grouping should rely on TabStripModelObserver',
  )
  const holderGroupTabs = sliceBetween(
    groupTabs,
    'for (auto* holder : holders) {\n    if (holder->pinned())',
    'return changed || HasTabGroup(group_id);',
  )
  assertIncludes(
    holderGroupTabs,
    'WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged(embedder);',
    'holder fallback grouping still emits manually',
  )

  const ungroupTabs = sliceBetween(
    holder,
    'bool WebContentsHolder::UngroupTabs(',
    'std::vector<WebContentsHolder::ExtensionTabGroupDetails>',
  )
  const nativeUngroupTabs = sliceBetween(
    ungroupTabs,
    'if (can_ungroup_with_model) {',
    'for (int32_t group_id : affected_group_ids) {\n    // Holder fallback',
  )
  assertOrder(
    nativeUngroupTabs,
    [
      'plan.tab_strip_model->RemoveFromGroup(plan.indices);',
      'MirrorTabStripModelGroupStateToHolders(',
      'WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged(embedder);',
      'return true;',
    ],
    'model-first tab ungrouping',
  )
  assertIncludes(
    nativeUngroupTabs,
    'WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged(embedder);',
    'model-first tab ungrouping emits explicitly because RemoveFromGroup does not publish through the adapter observer',
  )
  const holderUngroupTabs = sliceBetween(
    ungroupTabs,
    'for (int32_t group_id : affected_group_ids) {\n    // Holder fallback',
    'return true;',
  )
  assertIncludes(
    holderUngroupTabs,
    'WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged(embedder);',
    'holder fallback ungrouping still emits manually',
  )

  const moveGroup = sliceBetween(
    holder,
    'bool WebContentsHolder::MoveTabGroup(',
    'bool WebContentsHolder::DeleteTabGroup(',
  )
  const nativeMoveGroup = sliceBetween(
    moveGroup,
    'if (auto native_group_id = TabStripGroupIdFromNativeGroupId(group_id))',
    'std::vector<int32_t> remaining;',
  )
  assertOrder(
    nativeMoveGroup,
    [
      // A destination inside another group's block cannot be expressed in
      // the collection tree and CHECK-crashes MoveGroupTo. The holder
      // validates in the skip-moving coordinate space MoveGroupToImpl
      // actually resolves against, snapping to the enclosing block's start.
      'std::vector<int> remaining_model_indices;',
      '--snapped_index;',
      'tab_strip_model->MoveGroupTo(*native_group_id, snapped_index);',
      'MirrorTabStripModelGroupStateToHolders(',
      'return true;',
    ],
    'model-first tab group move',
  )
  assertIncludes(
    nativeMoveGroup,
    'WebContentsServiceImpl::ScheduleCurrentWindowWebContentsChanged(embedder);',
    'model-first tab group move ensures one deferred canonical publication',
  )
  assertNotIncludes(
    nativeMoveGroup,
    'WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged(embedder);',
    'model-first tab group move should not serialize synchronously',
  )
  const holderMoveGroup = sliceBetween(
    moveGroup,
    'std::vector<int32_t> remaining;',
    'return true;',
  )
  assertIncludes(
    holderMoveGroup,
    'WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged(embedder);',
    'holder fallback group move still emits manually',
  )

  const deleteGroup = sliceBetween(
    holder,
    'bool WebContentsHolder::DeleteTabGroup(',
    'content::WebContents* WebContentsHolder::EmbedderForExtensionWindowId(',
  )
  const nativeDeleteGroup = sliceBetween(
    deleteGroup,
    'if (group_wc_ids_by_embedder.size() == 1) {',
    'if (embedders.empty())',
  )
  assertOrder(
    nativeDeleteGroup,
    [
      'tab_strip_model->RemoveFromGroup(model_indices);',
      'MirrorTabStripModelGroupStateToHolders(',
      'EraseTabGroupSidecar(group_id);',
      'return true;',
    ],
    'model-first tab group delete',
  )
  assertIncludes(
    nativeDeleteGroup,
    'WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged(embedder);',
    'model-first tab group delete emits explicitly because RemoveFromGroup does not publish through the adapter observer',
  )
  const holderDeleteGroup = sliceBetween(
    deleteGroup,
    'if (embedders.empty())',
    'return true;',
  )
  assertIncludes(
    holderDeleteGroup,
    'WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged(embedder);',
    'holder fallback group delete still emits manually',
  )

  const moveGroupToEmbedder = sliceBetween(
    holder,
    'bool WebContentsHolder::MoveTabGroupToEmbedder(',
    'bool WebContentsHolder::GroupExtensionTabs(',
  )
  const nativeMoveGroupToEmbedder = sliceBetween(
    moveGroupToEmbedder,
    'if (source_embedders.size() == 1 && source_embedder &&',
    'for (auto* old_embedder : source_embedders) {',
  )
  assertOrder(
    nativeMoveGroupToEmbedder,
    [
      'source_model->DetachTabAtForInsertion(*index_it);',
      'std::vector<int32_t> source_order;',
      '&affected_group_ids, &source_order',
      'if (source_order.empty())',
    ],
    'model-first cross-window tab group source detach',
  )
  assertOrder(
    nativeMoveGroupToEmbedder,
    [
      'InsertHolderTabIntoModel(',
      'target_model->AddToGroupForRestore(target_group_indices,',
      'std::vector<int32_t> target_order;',
      '&affected_group_ids, &target_order',
      'return true;',
    ],
    'model-first cross-window tab group target insert',
  )
  assertNotIncludes(
    nativeMoveGroupToEmbedder,
    'WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged(',
    'model-first cross-window tab group transfer should rely on TabStripModelObserver',
  )
  const holderMoveGroupToEmbedder = sliceBetween(
    moveGroupToEmbedder,
    'auto& target_order = TabOrderByEmbedder()[target_embedder];',
    'return true;',
  )
  assertOrder(
    holderMoveGroupToEmbedder,
    [
      'holder->SetEmbedderWebContents(target_embedder);',
      'holder->PushBrowserTabState();',
      'WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged(\n      target_embedder);',
      'for (auto* source_embedder_to_notify : source_embedders) {',
      'WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged(\n          source_embedder_to_notify);',
    ],
    'holder fallback cross-window tab group transfer still emits manually',
  )

  const updateGroup = sliceBetween(
    holder,
    'bool WebContentsHolder::UpdateTabGroup(',
    'bool WebContentsHolder::MoveTabGroup(',
  )
  assertOrder(
    updateGroup,
    [
      'const bool requested_supported_model_visuals',
      'const bool requested_sol_metadata = metadata_json.has_value();',
      'has_supported_model_host && requested_supported_model_visuals',
      'ApplySupportedLiveTabGroupVisualsFromExtensionDetails(',
      'if (has_supported_model_host) {',
      'ClearTabGroupSidecarNonMetadataRecordsForSupportedLiveModel(',
    ],
    'model-first tab group visual update',
  )
  assertOrder(
    updateGroup,
    [
      'const bool should_notify_current_window_manually',
      '!has_supported_model_host || wrote_supported_model_visuals ||',
      'requested_sol_metadata;',
      'if (should_notify_current_window_manually) {',
      'WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged(embedder);',
    ],
    'tab group update manual notification covers native visual writes and fallback ownership',
  )

  const pinFromTabInterface = sliceBetween(
    browserWindow,
    'void ElectronTabInterface::SetPinned(bool pinned)',
    'void ElectronTabInterface::SetHighlighted(bool highlighted)',
  )
  assertOrder(
    pinFromTabInterface,
    [
      'WebContentsHolder::SetPinnedWithTabStripModel(holder->wc_id(),',
      'effective_pinned = holder->pinned();',
      'pinned_state_changed_callbacks_.Notify(this, pinned_);',
      'browser_window_->SyncShadowTabStripModel();',
    ],
    'model-backed tab pin bridge',
  )
  assertNotIncludes(
    pinFromTabInterface,
    'holder->SetPinned(pinned)',
    'holder-backed tab pin bridge must fail instead of falling back to holder pin state',
  )

  const nativePinnedObserver = sliceBetween(
    browserWindow,
    'void ElectronBrowserWindowInterface::OnTabPinnedStateChanged(',
    'void ElectronBrowserWindowInterface::TabGroupedStateChanged(',
  )
  assertIncludes(nativePinnedObserver, 'ScheduleCurrentWindowModelObserverEmit();')
})

test('remaining manual current-window notifications stay scoped to explicit non-observer responsibilities', () => {
  const holder = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc',
  )
  const service = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_service.cc',
  )
  const browserWindow = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/browser_window/electron_browser_window_interface.cc',
  )

  const holderManualNotify = /WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged/g
  assert.equal(
    countMatches(holder, holderManualNotify),
    23,
    'remaining holder-level manual current-window notifications need an explicit taxonomy update',
  )

  for (const [label, startMarker, endMarker, expectedCount] of [
    [
      'holder create suppressed-batch fallback',
      'int32_t WebContentsHolder::Create(',
      'void WebContentsHolder::NotifyMediaCaptureStateChanged(',
      1,
    ],
    [
      'window session restore coalesced replay',
      'WebContentsHolder::RestoreWindowSession(',
      'WebContentsHolder* WebContentsHolder::FromId(',
      2,
    ],
    [
      'holder fallback close',
      'void WebContentsHolder::DestroyImpl(',
      'void WebContentsHolder::FinishDeferredGuestTeardown(',
      1,
    ],
    [
      'holder adoption: model transfer (target + cross-window source) and legacy fallback (target + old window)',
      'bool WebContentsHolder::AdoptIntoEmbedder(',
      'bool WebContentsHolder::PromoteDetachedIntoEmbedder(',
      4,
    ],
    [
      'holder fallback move',
      'bool WebContentsHolder::MoveToIndex(int32_t wc_id, int32_t to_index)',
      'int32_t WebContentsHolder::CreateTabGroup()',
      1,
    ],
    [
      'holder fallback grouping',
      'bool WebContentsHolder::GroupTabs(',
      'bool WebContentsHolder::CreateEmptyTabGroup(',
      1,
    ],
    [
      'native and holder fallback ungrouping',
      'bool WebContentsHolder::UngroupTabs(',
      'std::vector<WebContentsHolder::ExtensionTabGroupDetails>',
      2,
    ],
    [
      'Sol metadata and unsupported-live group visual updates',
      'bool WebContentsHolder::UpdateTabGroup(',
      'bool WebContentsHolder::MoveTabGroup(',
      1,
    ],
    [
      'preserved-empty and holder fallback group move',
      'bool WebContentsHolder::MoveTabGroup(',
      'bool WebContentsHolder::DeleteTabGroup(',
      2,
    ],
    [
      'native and holder fallback group delete',
      'bool WebContentsHolder::DeleteTabGroup(',
      'content::WebContents* WebContentsHolder::EmbedderForExtensionWindowId(',
      2,
    ],
    [
      'holder fallback cross-window group transfer',
      'bool WebContentsHolder::MoveTabGroupToEmbedder(',
      'bool WebContentsHolder::GroupExtensionTabs(',
      2,
    ],
    [
      'surface-hosted tab-order fallback',
      'bool WebContentsHolder::SetSurfaceHosted(',
      'void WebContentsHolder::DestroyAll()',
      1,
    ],
    [
      'live-restore close fallback',
      'bool WebContentsHolder::StashForLiveRestoreClose(',
      'void WebContentsHolder::ResolveCloseRequest(',
      1,
    ],
    [
      'per-tab browser-state bridge',
      'void WebContentsHolder::PushBrowserTabState()',
      'void WebContentsHolder::ConfigureWebModalDialogManager()',
      0,
    ],
    [
      'print preview tab creation',
      'bool WebContentsHolder::OpenPrintPreview(',
      'void WebContentsHolder::PrintOpenPreview(',
      1,
    ],
    [
      'web popup tab creation',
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
    'service CreateMany manual notification coalescing',
  )

  for (const [label, startMarker, endMarker, expectedCount] of [
    [
      'service promote single compact acknowledgement',
      'void WebContentsServiceImpl::PromoteToCurrentWindow(',
      'void WebContentsServiceImpl::PromoteManyToCurrentWindow(',
      0,
    ],
    [
      'service promote many fallback reply',
      'void WebContentsServiceImpl::PromoteManyToCurrentWindow(',
      'void WebContentsServiceImpl::MoveToIndex(',
      1,
    ],
    [
      'service explicit current-window commit',
      'void WebContentsServiceImpl::CommitCurrentWindowOperation(',
      'void WebContentsServiceImpl::MaterializeTab(',
      1,
    ],
  ] as const) {
    assert.equal(
      countMatches(sliceBetween(service, startMarker, endMarker), /EmitCurrentWindowWebContentsChanged\(/g),
      expectedCount,
      label,
    )
  }

  const observerFlush = sliceBetween(
    browserWindow,
    'void ElectronBrowserWindowInterface::FlushCurrentWindowModelObserverEmit(',
    'void ElectronBrowserWindowInterface::OnTabStripModelChanged(',
  )
  assert.equal(countMatches(observerFlush, holderManualNotify), 1, 'single observer current-window flush')
})

test('pinned tab commits fail closed instead of applying local fallback state', () => {
  const runtime = readWorkspaceFile(
    'sol/src/renderer/features/tabs/hooks/use-contentview-runtime.ts',
  )
  const setPinned = sliceBetween(
    runtime,
    'const setTabPinned = React.useCallback',
    'const duplicateTab = React.useCallback',
  )

  assert.match(setPinned, /try \{\s*result = applyNativeTabTransactionAndSync\(/)
  assert.match(
    setPinned,
    /catch \(error\) \{\s*console\.warn\('\[browser-shell\] failed to sync native pinned tab state', error\)\s*return\s*\}/,
  )
  assert.match(
    setPinned,
    /catch \(error\) \{\s*console\.warn\('\[browser-shell\] failed to sync native pinned tab state', error\)\s*return\s*\}\s*if \(pinned\) \{\s*foldWorkspaceGroups\(\(prev\) => ungroupTabModel\(prev, tabId\)\)\s*\}\s*manager\.updateObservedState\(wc, \{ pinned \}\)/,
  )
})
