import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')
const workspaceRoot = resolve(repoRoot, '..')
const electronSourceRoot = process.env.INSPECTOR_ELECTRON_SRC_ROOT

function readRepoFile(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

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

test('Cmd+W dispatches native active close instead of stale React active tab id', () => {
  const source = readRepoFile('src/renderer/features/tabs/context/tabs-context.tsx')
  const shortcut = sliceBetween(
    source,
    "useBrowserShortcut('tabs.close'",
    "useBrowserShortcut('tabs.reopen-closed'",
  )

  assert.match(shortcut, /runtime\.closeActiveTab\(\)/)
  assert.doesNotMatch(shortcut, /runtime\.closeTab\(activeTab\.tabId\)/)
})

test('JS wrapper release cannot destroy a TabModel-owned native tab', () => {
  const holder = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc',
  )
  const release = sliceBetween(
    holder,
    'void WebContentsHolder::Release(int32_t wc_id)',
    '// static\nvoid WebContentsHolder::Destroy(',
  )
  const unbound = sliceBetween(
    holder,
    'void WebContentsHolder::OnUnboundFromViewport',
    'void WebContentsHolder::ScheduleBackgroundFreeze',
  )

  assert.match(release, /!holder->web_contents_owned_by_tab_model_/)
  assert.match(unbound, /refcount_ <= 0 && !web_contents_owned_by_tab_model_/)
})

test('TabManager queues active closes and uses subscribed native-highlighted handles per operation', () => {
  const source = readRepoFile('src/renderer/features/tabs/runtime/tab-manager.ts')
  const queue = sliceBetween(
    source,
    'private enqueueTabCommand',
    'open(url?',
  )
  const requestCloseActive = sliceBetween(
    source,
    'async requestCloseActiveTab',
    'async requestCreateActiveTab',
  )
  const requestCloseTabs = sliceBetween(
    source,
    'async requestCloseTabs',
    'private async requestCloseNativeActiveTabNow',
  )
  const requestNow = sliceBetween(
    source,
    'private async requestCloseNativeActiveTabNow',
    'private async requestCreateActiveTabNow',
  )

  assert.match(queue, /recordBenchmarkEvent\(`tabManager\.\$\{label\}\.queued`, detail\)/)
  assert.match(queue, /recordBenchmarkDuration\(`tabManager\.\$\{label\}\.queueWait`, requestedAtMs, detail\)/)
  assert.match(queue, /this\.tabCommandQueue\.then\(run, run\)/)
  assert.match(requestCloseActive, /this\.enqueueTabCommand\(/)
  assert.match(requestCloseActive, /'closeActiveTab'/)
  assert.match(requestCloseActive, /\(\) => this\.requestCloseNativeActiveTabNow\(options\)/)
  assert.match(source, /export function shouldBypassBeforeUnloadForRadiusOwnedTabClose/)
  assert.match(source, /url\.startsWith\('radius:\/\/'\)/)
  assert.match(requestCloseTabs, /options\.waitForBeforeUnload \?\? !liveTabs\.every\(shouldBypassBeforeUnloadForRadiusOwnedTabClose\)/)
  assert.match(requestCloseTabs, /waitForBeforeUnload \? undefined : 'fast-if-no-beforeunload'/)
  assert.match(requestCloseTabs, /const closedTabIds = new Set\(nativeResult\.closedTabIds\)/)
  assert.match(requestCloseTabs, /ids: this\.tabs[\s\S]*\.filter\(\(tabId\) => !closedTabIds\.has\(tabId\)\)/)
  assert.match(requestNow, /this\.tabs\.filter\(\(handle\) => !handle\.isDestroyed\)/)
  assert.match(requestNow, /const requestedActiveTabId = typeof options\.activeTabId === 'number' \? options\.activeTabId : null/)
  assert.match(requestNow, /orderedHandles\.find\(\(handle\) => handle\.id === requestedActiveTabId\)/)
  assert.match(requestNow, /handle\.highlighted === true/)
  assert.match(requestNow, /tabManager\.closeActiveTab\.localHandles/)
  assert.match(requestNow, /options\.beforeClose\?\.\(fallbackActiveWebContents/)
  assert.match(requestNow, /window\.browserShell\.closeNativeActiveTabFast/)
  assert.match(requestNow, /causeJson: JSON\.stringify\(cause\)/)
  assert.match(requestNow, /browser-window-ipc/)
  assert.match(requestNow, /namespace\.closeActiveTab\(\{[\s\S]*activeTab: fallbackActiveWebContents/)
  assert.match(requestNow, /restoreToken: closePreparation\?\.restoreToken/)
  assert.match(requestNow, /chromePhase: 'fast-if-no-beforeunload'/)
  assert.match(requestNow, /snapshotMode: 'deferred'/)
  assert.match(requestNow, /tabManager\.closeActiveTab\.nativeFastRequest/)
  assert.match(requestNow, /forkTiming: closeResult\.timing/)
  assert.match(requestNow, /const locallyProjectedIds = orderedHandles/)
  assert.match(requestNow, /\.filter\(\(id\) => !closed \|\| id !== fallbackActiveWebContents\.id\)/)
  assert.match(requestNow, /ids: locallyProjectedIds/)
  assert.doesNotMatch(requestNow, /nativeResult\.orderedTabIds/)
  assert.match(requestNow, /this\.foldNativeSnapshotOrder\(closeResult\.ids\)/)
  assert.match(requestNow, /native active close succeeded without authoritative tab order/)
  assert.match(requestNow, /blockedReason === 'beforeunload-required'/)
  assert.match(requestNow, /this\.requestCloseTabs\(\[fallbackActiveWebContents\]/)
  assert.match(requestCloseTabs, /native close succeeded without authoritative tab order/)
})

test('runtime close-active sends the native command before folding acknowledged state', () => {
  const source = readRepoFile('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
  const workspaceModelSource = readRepoFile('src/renderer/features/tabs/workspace/tab-workspace-model.ts')
  const closeActiveTab = sliceBetween(
    source,
    'const closeActiveTab = React.useCallback',
    'closeBrowserTabFromInternalPageRef.current =',
  )
  const adoptNativeCloseSnapshot = sliceBetween(
    source,
    'const adoptNativeCloseSnapshot = React.useCallback',
    'const closeTab = React.useCallback',
  )
  const adoptMainNativeCloseCommit = sliceBetween(
    source,
    'const adoptMainNativeCloseCommit = React.useCallback',
    'React.useEffect(() => {\n    const subscribe = window.browserShell.onNativeActiveTabCloseCommitted',
  )
  const workspaceClose = sliceBetween(
    workspaceModelSource,
    'async closeActiveTab(options:',
    '/**\n   * Stage-B write-through pathfinder: rename a workspace group.',
  )
  const nativeRequestIndex = closeActiveTab.indexOf('await workspaceModel.closeActiveTab')
  const projectionIndex = closeActiveTab.indexOf('adoptNativeCloseSnapshot(closeResult')
  const modelNativeRequestIndex = workspaceClose.indexOf('await closeActiveTab({')
  const modelFoldIndex = workspaceClose.indexOf('this.foldNativeCommit({')

  assert.ok(nativeRequestIndex >= 0)
  assert.ok(projectionIndex > nativeRequestIndex)
  assert.ok(modelNativeRequestIndex >= 0)
  assert.ok(modelFoldIndex > modelNativeRequestIndex)
  assert.doesNotMatch(source, /pendingOptimisticClose|close-active-tab-burst|queueCloseActiveBurst/)
  assert.match(adoptNativeCloseSnapshot, /nativeSnapshotKnownRef\.current = true/)
  assert.match(adoptNativeCloseSnapshot, /nativeSnapshotIdsRef\.current = \[\.\.\.authoritativeIds\]/)
  assert.match(adoptNativeCloseSnapshot, /rejected native close acknowledgement without authoritative order/)
  assert.match(adoptMainNativeCloseCommit, /workspaceModel\.getLatest\(\)\.orderedTabIds/)
  assert.doesNotMatch(adoptMainNativeCloseCommit, /manager\.list\(\)/)
})

test('Cmd+W prepares recently-closed metadata from cached history before native close', () => {
  const source = readRepoFile('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
  const recentlyClosedRequest = sliceBetween(
    source,
    'const recentlyClosedTabRequestForHandle = React.useCallback',
    'const stashRecentlyClosedTabForRestore = React.useCallback',
  )
  const closeActiveTab = sliceBetween(
    source,
    'const closeActiveTab = React.useCallback',
    'closeBrowserTabFromInternalPageRef.current =',
  )

  assert.match(recentlyClosedRequest, /lastKnownNavigationHistoryByTabIdRef\.current\.get\(wc\.id\)/)
  assert.match(recentlyClosedRequest, /browserDebugRef\.current\.tabs\.find/)
  assert.match(recentlyClosedRequest, /fallbackNavigationHistoryForRecentlyClosedTab\(userFacingUrl, title\)/)
  assert.doesNotMatch(recentlyClosedRequest, /navigationHistorySnapshotForWebContents\(wc\)/)
  assert.match(recentlyClosedRequest, /recentlyClosed\.requestFromCache/)
  assert.match(closeActiveTab, /context\.phase === 'beforeunload-retry'/)
  assert.match(closeActiveTab, /stashRecentlyClosedTabForRestore\(wc, request\)/)
  assert.match(closeActiveTab, /return request\?\.restoreToken \? \{ restoreToken: request\.restoreToken \} : undefined/)
  assert.match(closeActiveTab, /workspaceModel\.closeActiveTab\(/)
  assert.match(closeActiveTab, /workspaceSnapshot: workspaceCloseOutcome\.snapshot/)
})

test('runtime tab activation projects visible state while workspace model owns native selection', () => {
  const source = readRepoFile('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
  const workspaceModelSource = readRepoFile('src/renderer/features/tabs/workspace/tab-workspace-model.ts')
  const switchTab = sliceBetween(
    source,
    'const switchTab = React.useCallback',
    'const closeTab = React.useCallback',
  )
  const focusSplitCell = sliceBetween(
    source,
    'const focusSplitCell = React.useCallback',
    'const closeSplitCell = React.useCallback',
  )

  assert.match(source, /function browserStateWithProjectedActiveTab\(prev: BrowserState, activeTab: BrowserTab\)/)
  assert.match(switchTab, /const projectedActiveTab = tabFromWebContents\(/)
  assert.match(switchTab, /const projectedBrowserState = browserStateWithProjectedActiveTab\(/)
  assert.match(switchTab, /setBrowser\(projectedBrowserState\)/)
  assert.doesNotMatch(switchTab, /ACTIVE_SWITCH_SYNC_QUIET_MS/)
  assert.match(switchTab, /workspaceModel\.activateTab\(tabId,/)
  assert.match(switchTab, /acceptedNativeTabRevisionRef\.current = Math\.max\(/)
  assert.match(focusSplitCell, /const projectedActiveTab = tabFromWebContents\(/)
  assert.match(focusSplitCell, /workspaceModel\.activateTab\(targetTabId,/)
  assert.match(focusSplitCell, /const committedLayout = activationOutcome\.snapshot\.splits/)
  assert.doesNotMatch(focusSplitCell, /pendingNativeActivationAckRef/)
  assert.doesNotMatch(focusSplitCell, /foldNativeActivationAck/)
  assert.match(focusSplitCell, /setBrowser\(projectedBrowserState\)/)
  assert.doesNotMatch(focusSplitCell, /setNativeTabLayoutSnapshot\(/)
  assert.match(workspaceModelSource, /activateTab\(\s*tabId: number,/)
  assert.match(workspaceModelSource, /splits: splitsAfterActivation\(before\.splits, tabId, options\.focusedCellId\)/)
})

test('TabManager creates active tabs through the native queued active-create primitive', () => {
  const source = readRepoFile('src/renderer/features/tabs/runtime/tab-manager.ts')
  const requestCreateActive = sliceBetween(
    source,
    'async requestCreateActiveTab',
    'async requestCloseTabs',
  )
  const requestCreateNow = sliceBetween(
    source,
    'private async requestCreateActiveTabNow',
    'removeWithoutDestroy',
  )

  assert.match(requestCreateActive, /this\.enqueueTabCommand\(/)
  assert.match(requestCreateActive, /'createActiveTab'/)
  assert.match(requestCreateActive, /\(\) => this\.requestCreateActiveTabNow\(url, options\)/)
  assert.match(requestCreateNow, /getWebContentsNamespace\(\)\.createActiveTab\(createOptions\)/)
  assert.match(requestCreateNow, /tabManager\.createActiveTab\.nativeRequest/)
  assert.match(requestCreateNow, /forkTiming: result\.timing/)
  assert.match(requestCreateNow, /snapshotMode: 'deferred'/)
  assert.match(requestCreateNow, /this\.attach\(result\.tab/)
  assert.match(requestCreateNow, /index: typeof result\.index === 'number'/)
  assert.match(requestCreateNow, /tabManager\.createActiveTab\.localOrderSync/)
  assert.doesNotMatch(requestCreateNow, /this\.foldNativeSnapshotOrder\(result\.ids/)
  assert.match(requestCreateNow, /snapshot: result\.snapshot/)
})

test('runtime addTab uses active-create snapshot projection instead of immediate full refreshTabPresentation', () => {
  const source = readRepoFile('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
  const tabsContextSource = readRepoFile('src/renderer/features/tabs/context/tabs-context.tsx')
  const createActiveTab = sliceBetween(
    source,
    'const createActiveTab = React.useCallback',
    'const createOrAdoptActiveTab = React.useCallback',
  )
  const addTab = sliceBetween(
    source,
    'const addTab = React.useCallback',
    'const toggleTabGroupCollapsed',
  )
  const runtimeAddTabToGroupRight = sliceBetween(
    source,
    'const addTabToGroupRight = React.useCallback',
    'const addTab = React.useCallback',
  )
  const runtimeAddTabToRight = sliceBetween(
    source,
    'const addTabToRight = React.useCallback',
    'const deleteTabGroup = React.useCallback',
  )
  const contextAddTab = sliceBetween(
    tabsContextSource,
    'const addTab = React.useCallback',
    'const addTabToRight = React.useCallback',
  )
  const contextAddTabToRight = sliceBetween(
    tabsContextSource,
    'const addTabToRight = React.useCallback',
    'const addTabToGroupRight = React.useCallback',
  )
  const contextAddTabToGroupRight = sliceBetween(
    tabsContextSource,
    'const addTabToGroupRight = React.useCallback',
    'const addTabInActiveGroup = React.useCallback',
  )

  assert.match(createActiveTab, /workspaceModel\.createActiveTab\(nativeLoadTarget/)
  assert.match(createActiveTab, /const orderedTabIds = createOutcome\.snapshot\.orderedTabIds/)
  assert.match(createActiveTab, /return createOutcome\.snapshot\.splits/)
  assert.match(createActiveTab, /const nativeLoadTarget = loadTarget/)
  // Active creates load at birth: no deferred load gate, no materialize event.
  assert.doesNotMatch(createActiveTab, /deferredLoadUrl: loadTarget/)
  assert.doesNotMatch(createActiveTab, /deferredLoadDelayMs: 0/)
  assert.doesNotMatch(createActiveTab, /deferredLoadOnlyIfHighlighted: true/)
  assert.doesNotMatch(createActiveTab, /DEFERRED_NEWTAB_PLACEHOLDER_URL/)
  assert.doesNotMatch(createActiveTab, /deferredNewtab\.nativeMaterializeScheduled/)
  assert.doesNotMatch(createActiveTab, /scheduleDeferredNewtabMaterialization/)
  assert.match(createActiveTab, /snapshotDeferred: result\.snapshotDeferred === true/)
  assert.match(createActiveTab, /createActiveTab\.setBrowser\.reducer/)
  assert.doesNotMatch(source, /active-create-quiet-window/)
  assert.doesNotMatch(source, /managerSnapshotAddedActiveTabs/)
  assert.match(createActiveTab, /acceptedNativeTabRevisionRef\.current = Math\.max/)
  assert.match(createActiveTab, /scheduleDeferredTabPresentationRefresh\(BACKGROUND_MANAGER_SNAPSHOT_SYNC_MS/)
  assert.doesNotMatch(createActiveTab, /refreshTabPresentation\(\{\},/)
  assert.doesNotMatch(source, /workspaceModel\.createActiveTabs\(/)
  assert.doesNotMatch(source, /const createBlankTabs = React\.useCallback/)
  assert.match(tabsContextSource, /openBlankTabs: async \(count\)[\s\S]*runBrowserShortcut\('tabs\.new'/)
  assert.match(addTab, /createOrAdoptActiveTab\(rawValue, \{ source: 'runtime\.add-tab' \}\)/)
  assert.match(addTab, /return result\.tabId/)
  assert.doesNotMatch(addTab, /createTab\(rawValue, true\)/)
  assert.match(runtimeAddTabToGroupRight, /createActiveTab\(rawValue, \{/)
  assert.doesNotMatch(runtimeAddTabToGroupRight, /createOrAdoptActiveTab|warmNewtab/)
  assert.match(runtimeAddTabToGroupRight, /focus: 'preserve'/)
  assert.match(runtimeAddTabToGroupRight, /placement,/)
  assert.match(runtimeAddTabToGroupRight, /scheduleActiveContentViewFocus\(\{[\s\S]*targetTabId: tabId/)
  assert.doesNotMatch(runtimeAddTabToGroupRight, /createTab\(undefined, true/)
  assert.match(runtimeAddTabToRight, /createActiveTab\(undefined, \{[\s\S]*placement: \{ after: source \}/)
  assert.doesNotMatch(runtimeAddTabToRight, /createTab\(undefined, true/)
  assert.doesNotMatch(runtimeAddTabToRight, /refreshTabPresentation\(\{\}, createdTabId\)/)
  const closeActiveTab = sliceBetween(
    source,
    'const closeActiveTab = React.useCallback',
    'closeBrowserTabFromInternalPageRef.current',
  )
  assert.match(source, /type CloseActiveTabTargetSource =[\s\S]*'focused-slot'[\s\S]*'active-contentview'[\s\S]*'active-tab-ref'[\s\S]*'native-highlighted'/)
  assert.match(source, /function webContentsIdFromActiveContentView\(element: ContentViewElement \| null\)/)
  assert.match(source, /const resolveCloseActiveTabTarget = React\.useCallback/)
  assert.match(source, /const focusedLeaf = getFocusedLeaf\(tabSlotsRef\.current\)/)
  assert.match(source, /const activeContentViewTabId = webContentsIdFromActiveContentView\(activeContentViewRegistry\.getActive\(\)\)/)
  assert.match(closeActiveTab, /const closeTarget = resolveCloseActiveTabTarget\(refreshedTabsBeforeClose\)/)
  assert.doesNotMatch(closeActiveTab, /refreshedTabsBeforeClose\[0\]\?\.id/)
  assert.match(closeActiveTab, /const fallbackActiveTabId = closeTarget\.handle\.id/)
  assert.match(closeActiveTab, /workspaceModel\.closeActiveTab\(\{[\s\S]*activeTabId: fallbackActiveTabId/)
  assert.match(contextAddTab, /return runtime\.addTab\(url\)/)
  assert.doesNotMatch(contextAddTab, /removeBrowserTab/)
  assert.match(contextAddTabToRight, /return runtime\.addTabToRight\(tabId\)/)
  assert.doesNotMatch(contextAddTabToRight, /removeBrowserTab/)
  const blankGroupedAdd = contextAddTabToGroupRight.slice(
    contextAddTabToGroupRight.indexOf('const group = runtime.tabGroups.find'),
  )
  assert.doesNotMatch(blankGroupedAdd, /if \(tabId !== null\) removeBrowserTab\(tabId\)/)
})

test('Electron fork exposes queued active create and close current-window primitives', () => {
  const source = readWorkspaceFile('electron-dev/src/electron/lib/renderer/web-contents/web-contents.ts')
  const mojo = readWorkspaceFile('electron-dev/src/electron/shell/common/api/electron_api_contents_view.mojom')
  const service = readWorkspaceFile('electron-dev/src/electron/shell/browser/api/electron_api_web_contents_service.cc')
  const holder = readWorkspaceFile('electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc')
  const nativeBinding = readWorkspaceFile('electron-dev/src/electron/shell/renderer/api/electron_api_web_contents_native.cc')
  const queue = sliceBetween(
    source,
    'function enqueueCurrentWindowTabCommand',
    'function anchorWcIdForLayout',
  )
  const closeActive = sliceBetween(
    source,
    'async closeActiveTab',
    'async createActiveTab',
  )
  const createActive = sliceBetween(
    source,
    'async createActiveTab',
    'adoptTabsIntoCurrentWindow',
  )
  const prewarmedBlankEligibility = sliceBetween(
    source,
    'function shouldReusePrewarmedBlankTab',
    'function maintainPrewarmedBlankTabs',
  )

  assert.match(queue, /currentWindowTabCommandQueue\.then\(\s*\(\) => operation\(releaseQueueSlot\),\s*\(\) => operation\(releaseQueueSlot\)\s*\)/)
  assert.match(source, /const DEFAULT_PREWARMED_BLANK_TABS_PER_KEY = 1/)
  assert.doesNotMatch(prewarmedBlankEligibility, /params\.active === true/)
  assert.match(source, /currentWindowTransactionNeedsCommit/)
  assert.match(source, /suppressCurrentWindowNotification/)
  assert.match(source, /createOperations\.every\(canBatchNativeCreateTabOperation\)/)
  assert.match(source, /options\.reusePrewarmed !== false/)
  assert.match(source, /isBlankTabUrl\(options\.url\)/)
  // The native create-many batch accepts any URL (CreateMany navigates at
  // birth and commits once); only the prewarmed-pool batch stays blank-only.
  const nativeCreateBatchEligibility = sliceBetween(
    source,
    'function canBatchNativeCreateTabOperation',
    'function canBatchPrewarmedCreateTabOperation',
  )
  assert.doesNotMatch(nativeCreateBatchEligibility, /isBlankTabUrl/)
  assert.doesNotMatch(nativeCreateBatchEligibility, /reusePrewarmed ===/)
  assert.match(source, /webContents\.createTabs\(/)
  assert.match(source, /binding\.createMany\(nativeParamsList\)/)
  assert.match(source, /deferredLoadUrl\?: string/)
  assert.match(source, /deferredLoadUrl: _deferredLoadUrl/)
  assert.match(source, /getBinding\(\)\.scheduleDeferredLoad/)
  assert.match(source, /promoteManyToCurrentWindow/)
  assert.match(source, /function promotePrewarmedBlankTabs/)
  assert.match(source, /createOperations\.every\(canBatchPrewarmedCreateTabOperation\)/)
  assert.match(mojo, /suppress_current_window_notification/)
  assert.match(mojo, /deferred_load_url/)
  assert.match(mojo, /ScheduleDeferredLoad\(int32 wc_id,/)
  assert.match(mojo, /PromoteManyToCurrentWindow/)
  assert.match(mojo, /CreateMany\(array<WebContentsCreateParams> params,/)
  assert.match(nativeBinding, /suppressCurrentWindowNotification/)
  assert.match(nativeBinding, /deferredLoadUrl/)
  assert.match(nativeBinding, /\.SetMethod\("scheduleDeferredLoad",/)
  assert.match(nativeBinding, /\.SetMethod\("promoteManyToCurrentWindow",/)
  assert.match(nativeBinding, /\.SetMethod\("createMany", &WebContentsServiceNative::CreateMany_\)/)
  assert.match(nativeBinding, /CreateMany_\(/)
  assert.match(holder, /suppress_current_window_notification/)
  assert.match(holder, /!suppress_current_window_notification/)
  assert.match(holder, /WebContentsHolder::ScheduleDeferredLoad/)
  assert.match(holder, /WebContentsHolder::RunDeferredLoad/)
  assert.match(holder, /WebContentsHolder::CancelDeferredLoad/)
  assert.match(holder, /GetVisibleURL\(\)/)
  assert.match(holder, /GetLastCommittedURL\(\)/)
  assert.match(source, /export interface WebContentsCloseActiveTabOptions extends WebContentsCloseTabsOptions \{[\s\S]*activeTab\?: WebContentsRef/)
  assert.match(closeActive, /enqueueCurrentWindowTabCommand\(async \(releaseQueueSlot\) =>/)
  assert.match(closeActive, /const requestedActiveTab = options\.activeTab/)
  assert.match(closeActive, /const requestedActiveHandle =\s*requestedActiveTab !== undefined/)
  assert.match(closeActive, /handleFromRef\(requestedActiveTab\)/)
  assert.match(closeActive, /const fallbackHandles = requestedActiveHandle \? \[\] : currentWindowHandles\(\)/)
  assert.match(closeActive, /const activeHandle =\s*requestedActiveHandle[\s\S]*fallbackHandles\.find\(\(handle\) => handle\.highlighted\)/)
  assert.match(closeActive, /chromePhase === 'fast-if-no-beforeunload'/)
  assert.match(closeActive, /await getBinding\(\)\.closeFastIfNoBeforeUnload\(/)
  assert.match(closeActive, /options\.restoreToken \?\? ''/)
  assert.match(closeActive, /const ack = readNativeCloseAck\(nativeResult\)/)
  assert.match(closeActive, /snapshotDeferred: true/)
  assert.match(closeActive, /activeTabId: ack\.activeTabId/)
  assert.match(closeActive, /closedTabIds: \[activeHandle\.id\]/)
  assert.doesNotMatch(closeActive, /activeHandle\._markDestroyedFromNativeClose\(\)/)
  assert.doesNotMatch(closeActive, /createCurrentWindowReplySnapshot\(/)
  assert.doesNotMatch(closeActive, /dispatchCurrentWindowStateIds\(nativeResult, cause\)/)
  assert.doesNotMatch(closeActive, /scheduleDeferredCurrentWindowSnapshot\(anchor/)
  assert.doesNotMatch(closeActive, /emitCurrentWindowStateSnapshot\(nativeResult/)
  assert.match(closeActive, /blockedTabIds: \[activeHandle\.id\]/)
  assert.match(closeActive, /releaseQueueSlot\(\)/)
  assert.match(closeActive, /return webContents\.closeTabs\(\[activeHandle\]/)
  assert.match(source, /closeFastIfNoBeforeUnload native API is not available/)
  assert.match(
    mojo,
    /CloseFastIfNoBeforeUnload\(int32 wc_id, string cause_json,\s*int32 activate_wc_id,\s*string restore_token,\s*bool has_expected_revision,\s*uint64 expected_revision\)/,
  )
  assert.doesNotMatch(mojo, /\[Sync\]\s+CloseFastIfNoBeforeUnload/)
  assert.match(service, /WebContentsHolder::CloseFastIfNoBeforeUnload/)
  assert.match(service, /WebContentsHolder::StashForRestore\(wc_id, restore_token\)/)
  assert.match(service, /WebContentsHolder::CloseFastIfNoBeforeUnload\(\s*wc_id,\s*\/\*notify_current_window=\*\/false,\s*&reason,\s*has_activate_target \? activate_wc_id : -1\)/)
  assert.doesNotMatch(service, /SetPendingCloseActivate|ClearPendingCloseActivate/)
  assert.doesNotMatch(holder, /PendingCloseActivateByEmbedder|SetPendingCloseActivate|ClearPendingCloseActivate/)
  assert.match(holder, /NeedToFireBeforeUnloadOrUnloadEvents\(\)/)
  assert.match(holder, /WebContentsHasBeforeUnloadHandler/)
  assert.match(holder, /kBeforeUnloadHandler/)
  assert.match(holder, /beforeunload-required/)
  assert.match(nativeBinding, /v8::Local<v8::Promise> CloseFastIfNoBeforeUnload_/)
  assert.match(source, /function scheduleDeferredCurrentWindowSnapshot/)
  assert.match(source, /function commitAndDispatchCurrentWindowIds/)
  assert.match(source, /function readCurrentWindowStateIds/)
  assert.match(source, /function createCurrentWindowReplySnapshot/)
  assert.doesNotMatch(source, /function dispatchCurrentWindowStateIds/)
  assert.match(createActive, /enqueueCurrentWindowTabCommand\(async \(\) =>/)
  assert.match(createActive, /snapshotMode === 'deferred'/)
  assert.match(createActive, /commitAndDispatchCurrentWindowIds\(cause\)/)
  assert.match(createActive, /scheduleDeferredCurrentWindowSnapshot\(tab/)
  assert.match(createActive, /webContents\.createTab\(\{/)
  assert.match(createActive, /active: true/)
  assert.match(createActive, /createCurrentWindowSnapshot\(tab, \{ cause \}\)/)
  assert.match(source, /prewarmBlankTabs\(params: WebContentsCreateParams/)
  assert.match(source, /schedulePrewarmBlankTabs\(params, targetCount\)/)
  const tabManagerSource = readRepoFile('src/renderer/features/tabs/runtime/tab-manager.ts')
  assert.match(tabManagerSource, /typeof window\.webContents\.prewarmBlankTabs !== 'function'/)
  assert.doesNotMatch(tabManagerSource, /prewarmBlankTabsIfReady|blankTabPrewarmOptions/)
  assert.doesNotMatch(tabManagerSource, /getWebContentsNamespace\(\)\.prewarmBlankTabs\(/)
})
