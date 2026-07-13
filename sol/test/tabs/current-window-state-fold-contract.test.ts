import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')
const workspaceRoot = resolve(repoRoot, '..')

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
  assertIncludes(schedule, 'pending_current_window_model_observer_emit_')
  assertOrder(
    schedule,
    [
      'pending_current_window_model_observer_emit_ = true;',
      '++current_window_model_observer_emit_generation_',
      'PostTask(',
      'FlushCurrentWindowModelObserverEmit(generation)',
    ],
    'observer current-window schedule',
  )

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
      'payload.tab_states_json',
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

test('fast-close replies are payload-only while native observer events dispatch authoritative tab states', () => {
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
    'void WebContentsServiceImpl::CloseFastIfNoBeforeUnload(',
    'void WebContentsServiceImpl::CloseTabsFastIfNoBeforeUnload(',
  )
  assertOrder(
    singleClose,
    [
      'std::string tab_states_json;',
      'CollectCurrentWindowWebContentsPayload(',
      '/*increment_revision=*/false',
      'CurrentWindowLayoutReadMode::kPeekOnly',
      'AssignCurrentWindowWebContentsPayloadOutputs(',
      'layout_revision, tab_states_json);',
    ],
    'single fast-close state payload',
  )
  assertNotIncludes(
    singleClose,
    'EmitCurrentWindowWebContentsChanged(',
    'single fast-close success should leave current-window dispatch to the native observer',
  )

  const multiClose = sliceBetween(
    service,
    'void WebContentsServiceImpl::CloseTabsFastIfNoBeforeUnload(',
    'void WebContentsServiceImpl::AdoptIntoCurrentWindow(',
  )
  assertOrder(
    multiClose,
    [
      'std::string tab_states_json;',
      'CollectCurrentWindowWebContentsPayload(',
      '/*increment_revision=*/false',
      'CurrentWindowLayoutReadMode::kPeekOnly',
      'AssignCurrentWindowWebContentsPayloadOutputs(',
      'layout_revision, tab_states_json);',
    ],
    'multi fast-close state payload',
  )
  assertNotIncludes(
    multiClose,
    'EmitCurrentWindowWebContentsChanged(',
    'multi fast-close success should leave current-window dispatch to the native observer',
  )

  const contract = sliceBetween(
    mojom,
    '[Sync] CloseFastIfNoBeforeUnload(',
    '// Adopt an existing holder-backed WebContents into the BrowserWindow',
  )
  assert.match(contract, /string tab_states_json\);/)

  const singleNative = sliceBetween(
    native,
    'v8::Local<v8::Value> CloseFastIfNoBeforeUnload_(',
    'v8::Local<v8::Value> CloseTabsFastIfNoBeforeUnload_(',
  )
  assertIncludes(singleNative, 'result.Set("tabStatesJson", tab_states_json);')

  const multiNative = sliceBetween(
    native,
    'v8::Local<v8::Value> CloseTabsFastIfNoBeforeUnload_(',
    'v8::Local<v8::Promise> Close_(',
  )
  assertIncludes(multiNative, 'result.Set("tabStatesJson", tab_states_json);')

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
      'activeTabIdFromCurrentWindowDispatchStates(states)',
    ],
    'renderer current-window state dispatch',
  )

  const rendererEventSubscription = sliceBetween(
    renderer,
    'function ensureEventSubscription()',
    '// =============================================================================',
  )
  assertOrder(
    rendererEventSubscription,
    [
      "if (event.type === 'current-window-webcontents-changed')",
      'const states = currentWindowDispatchStates(state, undefined, cause, revision);',
      'activeTabIdFromCurrentWindowDispatchStates(states)',
    ],
    'renderer native event sparse-state fallback',
  )

  const rendererCloseTabs = sliceBetween(
    renderer,
    'async closeTabs(',
    'async closeActiveTab(',
  )
  assertIncludes(rendererCloseTabs, 'const { ids, revision, layoutRevision } = readCurrentWindowStateIds(nativeResult);')
  assertIncludes(rendererCloseTabs, 'const snapshot = createCurrentWindowReplySnapshot(nativeResult, anchor, cause);')
  assertNotIncludes(rendererCloseTabs, 'dispatchCurrentWindowStateIds(nativeResult, cause);')
  assertNotIncludes(rendererCloseTabs, 'emitCurrentWindowStateSnapshot(nativeResult, anchor, cause);')

  const rendererCloseActiveTab = sliceBetween(
    renderer,
    'async closeActiveTab(',
    'async createActiveTab(',
  )
  assertIncludes(rendererCloseActiveTab, 'const { ids, revision, layoutRevision } = readCurrentWindowStateIds(nativeResult);')
  assertIncludes(rendererCloseActiveTab, 'const snapshot = createCurrentWindowReplySnapshot(nativeResult, anchor, cause);')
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
      '*observer_covered_out = true;',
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

  const singleServicePromote = sliceBetween(
    service,
    'void WebContentsServiceImpl::PromoteToCurrentWindow(',
    'void WebContentsServiceImpl::PromoteManyToCurrentWindow(',
  )
  assertOrder(
    singleServicePromote,
    [
      'bool observer_covered = false;',
      '&observer_covered);',
      'if (success && !observer_covered) {',
      'EmitCurrentWindowWebContentsChanged(',
      '} else {',
      'CollectCurrentWindowWebContentsPayload(',
      '/*increment_revision=*/false',
      'CurrentWindowLayoutReadMode::kPeekOnly',
      'AssignCurrentWindowWebContentsPayloadOutputs(',
    ],
    'single promote fallback emit and observer-covered reply-only payload',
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

  const applyOrder = sliceBetween(
    renderer,
    'function applyCurrentWindowTabOrder(',
    'function groupPlacementForIndex(',
  )
  assertOrder(
    applyOrder,
    [
      'let movedAny = false;',
      'handle._moveToIndexRaw(target)',
      'movedAny = true;',
      'if (movedAny) {',
      'markCurrentWindowTransactionObserverCovered();',
    ],
    'transactional native tab reorders are observer-covered',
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
      'const result = getBinding().groupTabs(wcIds, options.groupId);',
      'if (!result.success) {',
      'const update: { collapsed?: boolean; color?: string; title?: string; metadata?: unknown } = {};',
      'if (Object.keys(update).length > 0 && wcIds.length > 0) {',
      'keep the explicit transaction commit as the coalescing boundary.',
      'normalizeTabGroupResult(',
      'forceCurrentWindowTransactionCommit();',
      '} else {',
      'markCurrentWindowTransactionObserverCovered();',
    ],
    'simple transactional group membership is observer-covered',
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
      'const success = handle.setPinned(pinned);',
      'if (!success) return false;',
      'markCurrentWindowTransactionObserverCovered();',
    ],
    'transactional pin changes are observer-covered',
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
      'applyCurrentWindowTabOrder(orderedHandles);',
      'return webContents.setTabLayout(next, anchorTab);',
    ],
    'split tab transactions may combine observer-covered reorders with layout writes',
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

test('model-first current-window mutations narrow observer-covered manual notifications', () => {
  const holder = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc',
  )
  const browserWindow = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/browser_window/electron_browser_window_interface.cc',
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
    'bool WebContentsHolder::ActivateWithTabStripModel(',
  )
  assertOrder(
    moveTab,
    [
      'tab_strip_model->MoveWebContentsAt(',
      'WriteTabOrderFallbackFromTabStripModelForEmbedder(embedder)',
    ],
    'model-first tab move',
  )
  assertNotIncludes(
    moveTab,
    'WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged(embedder);',
    'model-first tab move should rely on TabStripModelObserver',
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
      'ApplyTabStripModelSelectionSideEffects(selected)',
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
      'ApplyTabStripModelSelectionSideEffects(selected)',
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
      'tab_strip_model->DetachAndDeleteWebContentsAt(model_index);',
      'MirrorTabStripModelStateToHolders(',
      'detached_from_tab_strip_model = true;',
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
  assertNotIncludes(
    modelAdoptIntoEmbedder,
    'WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged(',
    'model-first tab adoption/transfer should rely on TabStripModelObserver',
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
      'return true;',
    ],
    'model-first tab ungrouping',
  )
  assertNotIncludes(
    nativeUngroupTabs,
    'WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged(embedder);',
    'model-first tab ungrouping should rely on TabStripModelObserver',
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
      'tab_strip_model->MoveGroupTo(*native_group_id, to_index);',
      'MirrorTabStripModelGroupStateToHolders(',
      'return true;',
    ],
    'model-first tab group move',
  )
  assertNotIncludes(
    nativeMoveGroup,
    'WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged(embedder);',
    'model-first tab group move should rely on TabStripModelObserver',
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
  assertNotIncludes(
    nativeDeleteGroup,
    'WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged(embedder);',
    'model-first tab group delete should rely on TabStripModelObserver',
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
      '!has_supported_model_host || requested_sol_metadata;',
      'if (should_notify_current_window_manually) {',
      'WebContentsServiceImpl::NotifyCurrentWindowWebContentsChanged(embedder);',
    ],
    'tab group update manual notification fallback',
  )

  const pinFromTabInterface = sliceBetween(
    browserWindow,
    'void ElectronTabInterface::SetPinned(bool pinned)',
    'void ElectronTabInterface::SetHighlighted(bool highlighted)',
  )
  assertOrder(
    pinFromTabInterface,
    [
      'holder->SetPinned(pinned);',
      'pinned_state_changed_callbacks_.Notify(this, pinned_);',
      'browser_window_->SyncShadowTabStripModel();',
    ],
    'holder-backed tab pin bridge',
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
    20,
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
      'holder fallback adoption and cross-window transfer',
      'bool WebContentsHolder::AdoptIntoEmbedder(',
      'bool WebContentsHolder::PromoteDetachedIntoEmbedder(',
      2,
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
      'holder fallback ungrouping',
      'bool WebContentsHolder::UngroupTabs(',
      'std::vector<WebContentsHolder::ExtensionTabGroupDetails>',
      1,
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
      'holder fallback group delete',
      'bool WebContentsHolder::DeleteTabGroup(',
      'content::WebContents* WebContentsHolder::EmbedderForExtensionWindowId(',
      1,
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
      1,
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

  for (const [label, startMarker, endMarker] of [
    [
      'service promote single fallback reply',
      'void WebContentsServiceImpl::PromoteToCurrentWindow(',
      'void WebContentsServiceImpl::PromoteManyToCurrentWindow(',
    ],
    [
      'service promote many fallback reply',
      'void WebContentsServiceImpl::PromoteManyToCurrentWindow(',
      'void WebContentsServiceImpl::MoveToIndex(',
    ],
    [
      'service explicit current-window commit',
      'void WebContentsServiceImpl::CommitCurrentWindowOperation(',
      'void WebContentsServiceImpl::MaterializeTab(',
    ],
  ] as const) {
    assert.equal(
      countMatches(sliceBetween(service, startMarker, endMarker), /EmitCurrentWindowWebContentsChanged\(/g),
      1,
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
