import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { electronSourceTest as test } from '../helpers/electron-source'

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

test('native stream returns a compact create ack before the deferred canonical notification', () => {
  const main = readRepoFile('src/main/index.ts')
  const create = sliceBetween(
    main,
    'function createNativeBlankBrowserTabs',
    'let nativeNewTabShortcutFallbackLogged',
  )
  assert.match(create, /deferCurrentWindowNotification: true/)
  assert.match(create, /resultMode: 'webContentsHandleIds'/)

  const holder = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc',
  )
  assert.match(holder, /options\.defer_current_window_notification/)
  assert.match(holder, /NotifyCurrentWindowTabMutationAck\([\s\S]{0,180}"create"/)
  assert.match(holder, /PostTask\([\s\S]{0,180}notify_current_window/)
  assert.match(holder, /const bool batch_lazy_model_mirror =/)
  assert.match(holder, /batch_lazy_model_mirror_wc_ids\.push_back\(wc_id\)/)
  assert.match(holder, /if \(!batch_lazy_model_mirror_wc_ids\.empty\(\)\)[\s\S]{0,1800}MirrorTabStripModelStateToHolders/)
  const service = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_service.cc',
  )
  assert.match(service, /IsAckCoveredCompactCurrentWindowCause/)
  assert.match(service, /CurrentWindowPayloadDetailMode::kCompactAckCoveredCanonical/)
  assert.match(service, /if \(!compact_ack_covered_canonical\) \{[\s\S]{0,180}CurrentWindowTabStatesJson/)
  const rendererWebContents = readWorkspaceFile(
    'electron-dev/src/electron/lib/renderer/web-contents/web-contents.ts',
  )
  assert.match(
    rendererWebContents,
    /event\.type === 'current-window-tab-layout-changed'[\s\S]*?const orderedTabIds = tabStripSnapshot\.ids;[\s\S]*?parseTabLayoutSnapshot\([\s\S]*?orderedTabIds\s*\)[\s\S]*?notifyCurrentWindowTabLayoutListeners\([\s\S]*?orderedTabIds/,
  )
  assert.match(
    rendererWebContents,
    /function notifyCurrentWindowTabLayoutListeners\([\s\S]*?shouldDeferCurrentWindowSnapshotForCause\(cause\)[\s\S]*?scheduleDeferredCurrentWindowSnapshot\(undefined, \{[\s\S]*?delayMs: 1500[\s\S]*?return;[\s\S]*?emitCurrentWindowSnapshot/,
  )
  const mojom = readWorkspaceFile(
    'electron-dev/src/electron/shell/common/api/electron_api_contents_view.mojom',
  )
  assert.match(mojom, /affected_wc_ids,[\s\S]{0,80}ordered_wc_ids/)
  assert.ok(
    mojom.indexOf('OnCurrentWindowTabMutationAck') <
      mojom.indexOf('OnCurrentWindowWebContentsChanged'),
    'compact ack and canonical snapshot share one ordered associated event stream',
  )
})

test('Radius create ack projection is incremental and the observer echo only converges revisions', () => {
  const runtime = readRepoFile('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
  const acknowledgementService = readRepoFile(
    'src/renderer/features/tabs/runtime/renderer-native-tab-mutation-ack-service.ts',
  )
  const ack = sliceBetween(
    runtime,
    'const adoptNativeTabMutationAck = React.useCallback',
    'const setTabDisplayMetadata = rendererTabDisplayMetadataStore.set',
  )
  assert.match(ack, /projectCreatedTabs\(/)
  assert.match(ack, /ack\.orderedTabIds/)
  assert.match(ack, /const acceptedProjection = readAcceptedNativeProjection\(\)/)
  assert.match(ack, /acceptedBeforeIds = acceptedProjection\.known/)
  assert.match(ack, /tabSlotsFromTabIds\(orderedTabIds/)
  assert.match(ack, /manager\.foldNativeSnapshotOrder\(orderedTabIds, activeHandles \?\? \[\]\)/)
  assert.match(ack, /workspaceModel\.foldNativeCommit\(\{[\s\S]*ids: orderedTabIds,[\s\S]*statesById: nextNativeStates,[\s\S]*activeTabId,[\s\S]*splits: nextLayout/)
  assert.match(ack, /publication: 'manual'/)
  assert.match(ack, /newlyActiveTabIds/)
  assert.match(ack, /tabFromNativeSnapshotState\(/)
  assert.match(acknowledgementService, /onCurrentWindowTabMutationAck/)
  assert.match(runtime, /nativeTabMutationAck: \{[\s\S]*?onAck: adoptNativeTabMutationAck/)
  assert.match(ack, /nativeTabMutationAck\.create\.activeCommitEnqueued/)
  assert.match(ack, /nativeTabMutationAck\.create\.commitEnqueued/)
  assert.match(ack, /scheduleCompactNativeMutationProjection\(\)/)
  assert.match(ack, /flushCompactNativeMutationProjection\('active-created'\)/)
  assert.match(runtime, /compactNativeMutationProjectionLastAckAtRef/)
  assert.match(runtime, /COMPACT_NATIVE_MUTATION_PROJECTION_QUIET_MS = 4/)
  assert.match(runtime, /COMPACT_NATIVE_MUTATION_PROJECTION_MAX_WAIT_MS = 32/)
  assert.match(runtime, /waitingForMs < COMPACT_NATIVE_MUTATION_PROJECTION_MAX_WAIT_MS/)
  assert.match(runtime, /visualProjectionFrameDeferredForBurst/)
  assert.match(ack, /const currentBrowserState = browserPresentation\.getLatest\(\)/)
  assert.match(ack, /projectCreatedTabs\(currentBrowserState\.tabs/)
  assert.match(ack, /browserPresentation\.stage\(projectedBrowserState\)/)
  assert.doesNotMatch(ack, /setBrowser\(projectedBrowserState\)/)
  assert.doesNotMatch(ack, /setBrowser\(\(prev\)/)
  assert.doesNotMatch(ack, /refreshTabPresentation\(/)
  assert.doesNotMatch(ack, /flushSync\(/)
  assert.doesNotMatch(ack, /React\.startTransition\(/)
  assert.doesNotMatch(ack, /getCurrentWindowWebContentsHandlesById\(\s*newTabIds/)

  const observer = sliceBetween(
    runtime,
    'const handleNativeWindowChanged = (',
    'const prepareNativeWindowSnapshotReconcile = (',
  )
  assert.match(observer, /nativeWindowChanged\.awaitingCompleteSnapshot/)
  assert.doesNotMatch(observer, /adoptNativeNewTabShortcutAppend/)
  assert.doesNotMatch(observer, /acceptedNativeTabRevisionRef\.current = Math\.max/)
  assert.doesNotMatch(observer, /setTabSlots\(/)
  assert.doesNotMatch(observer, /setTabGroups\(/)
  assert.doesNotMatch(observer, /setBrowser\(/)
  assert.doesNotMatch(observer, /flushSync\(/)
  assert.doesNotMatch(runtime, /pendingNativeCreateAckTabIdsRef/)
  assert.doesNotMatch(runtime, /nativeWindowSnapshot\.createAckCanonicalFolded/)
})

test('background tab membership does not invalidate the active content frame', () => {
  const tabsContext = readRepoFile('src/renderer/features/tabs/context/tabs-context.tsx')
  const frameContextType = sliceBetween(
    tabsContext,
    'type TabsFrameContextProps = Pick<',
    'const TabsFrameActionContext',
  )
  assert.doesNotMatch(frameContextType, /activeBrowserViewContext/)
  assert.match(tabsContext, /const ActiveBrowserViewContext = createContext/)
  assert.match(tabsContext, /<ActiveBrowserViewContext\.Provider value=\{activeBrowserViewContext\}>/)

  const splitCell = readRepoFile('src/renderer/features/shell/components/browser-split-cell.tsx')
  assert.match(splitCell, /React\.useSyncExternalStore\([\s\S]*browserShellTabExtrasStore\.getExtras\(leaf\.tabId\)/)
  assert.doesNotMatch(splitCell, /useChatConversations/)

  const chatChrome = readRepoFile('src/renderer/features/chat/host/hooks/use-chat-chrome-state.ts')
  assert.match(chatChrome, /useChatHostChromeState\(\)/)
  assert.match(chatChrome, /browserShellTabExtrasStore\.getExtras\(browserTabId\)/)
  assert.doesNotMatch(chatChrome, /useChatHostState\(\)/)
})

test('per-tab host events subscribe incrementally instead of rebinding every tab', () => {
  const runtime = readRepoFile('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
  const managedEventHook = sliceBetween(
    runtime,
    'function useManagedWebContentsEvent(',
    'export function useContentViewRuntime',
  )
  assert.match(managedEventHook, /manager\.onTabAdded\(subscribe\)/)
  assert.match(managedEventHook, /manager\.onTabRemoved\(unsubscribe\)/)
  assert.match(managedEventHook, /const handlers = new Map<WebContentsHandle, EventListener>\(\)/)

  const closeSubscription = sliceBetween(
    runtime,
    "useManagedWebContentsEvent(manager, 'close'",
    'const clearEditingTabGroupIfEmpty',
  )
  assert.match(closeSubscription, /closeTab\(wc\.id\)/)
  assert.doesNotMatch(closeSubscription, /managerSnapshot\.tabs/)

  assert.doesNotMatch(
    runtime,
    /useManagedWebContentsEvent\(manager, 'picture-in-picture-button-click',[\s\S]*?switchTab\(wc\.id\)/,
  )
})

test('persistent tab metadata writes do not block the renderer tab-mutation frame', () => {
  const metadataSync = readRepoFile(
    'src/renderer/features/tabs/runtime/renderer-tab-metadata-sync-service.ts',
  )
  assert.match(metadataSync, /handle\.setMetadataAsync\(metadata\)/)
  assert.match(metadataSync, /Promise\.resolve\(handle\.setMetadata\?\.\(metadata\) !== false\)/)
  assert.match(metadataSync, /void commit\.then\(\(metadataWasSet\)/)
  assert.doesNotMatch(metadataSync, /React\./)

  const rendererBinding = readWorkspaceFile(
    'electron-dev/src/electron/lib/renderer/web-contents/web-contents.ts',
  )
  assert.match(rendererBinding, /setTabMetadataAsync\?\(wcId: number, metadata: unknown\): Promise<boolean>/)
  assert.match(rendererBinding, /async setMetadataAsync\(metadata: unknown\): Promise<boolean>/)

  const nativeBinding = readWorkspaceFile(
    'electron-dev/src/electron/shell/renderer/api/electron_api_web_contents_native.cc',
  )
  assert.match(nativeBinding, /SetMethod\("setTabMetadataAsync"/)
  assert.match(nativeBinding, /SetTabMetadataAsync_\(gin::Arguments\* args\)/)
  assert.match(nativeBinding, /service_->SetTabMetadata\([\s\S]*?base::BindOnce/)
})

test('blank newtab focus uses one renderer-window activation service instead of retry timers', () => {
  const runtime = readRepoFile('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
  const focus = readRepoFile(
    'src/renderer/features/tabs/runtime/renderer-newtab-focus-service.ts',
  )
  assert.match(focus, /this\.focusedSession\.requestFocus\(targetTabId\)/)
  assert.doesNotMatch(focus, /setTimeout/)
  assert.doesNotMatch(focus, /RETRY_DELAYS/)
  assert.doesNotMatch(runtime, /scheduleWarmNewtabGuestFocus/)
  assert.doesNotMatch(runtime, /onNewTabAddressBarFocusRequested/)

  const warmAdopt = sliceBetween(
    runtime,
    'const adoptWarmNewtabSurfaceNow = React.useCallback',
    'const createTab = React.useCallback',
  )
  assert.match(warmAdopt, /scheduleBlankTabAddressBarFocus\(handle\.id, \{ traceId: 'warm-newtab-adopt' \}\)/)
  assert.doesNotMatch(warmAdopt, /cancelActiveAddressBarForTabLifecycle\('warm-newtab-adopt'\)/)
  assert.doesNotMatch(warmAdopt, /focusContentViewGuest/)

  const addressBar = readRepoFile('src/renderer/features/navigation/components/address-bar.tsx')
  assert.match(addressBar, /getWindowRendererOmniboxWindowController\(\)/)
  assert.match(
    addressBar,
    /nativeOmniboxWindowController\.update\(nativeOmniboxSurfaceOwner, \{/,
  )
  assert.match(
    addressBar,
    /nativeOmniboxWindowController\.activateSurface\(nativeOmniboxSurfaceOwner\)/,
  )
  assert.doesNotMatch(addressBar, /AddressBarFocusIntent/)
  assert.match(addressBar, /input\.focus\(\{ preventScroll: true \}\)/)

  const windowController = readRepoFile(
    'src/renderer/features/navigation/services/renderer-omnibox-window-controller.ts',
  )
  assert.match(windowController, /this\.focusedSessions\.createHost\(\)/)
  assert.match(windowController, /entry\.focusedSession\.update\(\{/)
  assert.match(windowController, /const openedNativeOmnibar = await this\.openNative/)
  assert.match(windowController, /isOverlayAvailable/)
  assert.match(windowController, /typeof availability === 'boolean'/)

  const browserShellPreload = readRepoFile('src/preload/lib/browser-shell.ts')
  assert.match(browserShellPreload, /let omnibarOverlayAvailability: boolean \| null = null/)
  assert.match(browserShellPreload, /if \(omnibarOverlayAvailability !== null\) return omnibarOverlayAvailability/)

  const nativeBridge = readRepoFile('src/main/features/navigation/native-omnibar-overlay-bridge.ts')
  assert.match(nativeBridge, /join\(process\.cwd\(\), moduleRelativePath\)/)

})

test('Cmd+W uses a compact native acknowledgement and one Radius close delta', () => {
  const runtime = readRepoFile('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
  const closeService = readRepoFile(
    'src/renderer/features/tabs/runtime/renderer-tab-close-service.ts',
  )
  const close = sliceBetween(
    runtime,
    'const closeActiveTab = React.useCallback',
    'const adoptBatchCloseOutcome = React.useCallback',
  )
  assert.doesNotMatch(runtime, /CLOSE_ACTIVE_BURST|pendingOptimisticClose|queueCloseActiveBurst/)
  assert.match(close, /rendererTabCloseService\.closeActiveTab\(/)
  assert.match(closeService, /binding\.workspaceModel\.closeActiveTab\(/)
  assert.match(
    runtime,
    /const adoptBatchCloseOutcome = React\.useCallback\([\s\S]*?workspaceSnapshot: outcome\.snapshot/,
  )
  assert.match(close, /closeActiveTab\.nativeSuccessor/)

  const adoption = sliceBetween(
    runtime,
    'const adoptNativeCloseSnapshot = React.useCallback',
    'const closeTab = React.useCallback',
  )
  assert.match(adoption, /projectClosedTabs\(/)
  assert.match(adoption, /closeTabsPreservingActiveSlotIdentity\(/)
  assert.match(adoption, /browserPresentation\.stage\(projectedBrowserState\)/)
  assert.match(adoption, /browserPresentation\.publishLatest\(\)/)
  assert.match(adoption, /unstable_batchedUpdates\(/)
  assert.doesNotMatch(adoption, /refreshTabPresentation\(/)
  assert.doesNotMatch(adoption, /tabSlotsFromTabIds\(/)
  assert.doesNotMatch(adoption, /flushSync\(/)

  const mojom = readWorkspaceFile(
    'electron-dev/src/electron/shell/common/api/electron_api_contents_view.mojom',
  )
  const nativeContract = sliceBetween(
    mojom,
    'CloseFastIfNoBeforeUnload',
    '[Sync] CloseTabsFastIfNoBeforeUnload',
  )
  assert.doesNotMatch(nativeContract, /\[Sync\]/)
  assert.match(nativeContract, /active_wc_id,[\s\S]*revision,[\s\S]*layout_revision/)
  assert.match(nativeContract, /service_total_ms,[\s\S]*native_mutation_ms,[\s\S]*ack_state_ms/)
  assert.doesNotMatch(nativeContract, /array<int32> wc_ids/)
  assert.doesNotMatch(nativeContract, /layout_json/)
  assert.doesNotMatch(nativeContract, /tab_states_json/)

  const service = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_service.cc',
  )
  const nativeClose = sliceBetween(
    service,
    'WebContentsServiceImpl::CommitFastCurrentWindowTabClose',
    'void WebContentsServiceImpl::CloseTabsFastIfNoBeforeUnload',
  )
  assert.match(nativeClose, /IncrementCurrentWindowRevisionForEmbedder/)
  assert.match(nativeClose, /PublishCompactCurrentWindowMutation/)
  assert.match(nativeClose, /service_total_ms/)
  assert.match(nativeClose, /native_mutation_ms/)
  assert.doesNotMatch(nativeClose, /EmitCurrentWindowWebContentsChanged/)
  assert.doesNotMatch(nativeClose, /CollectCurrentWindowWebContentsPayload/)

  const compactCanonical = sliceBetween(
    service,
    'void WebContentsServiceImpl::PublishCompactCurrentWindowMutation(',
    'void WebContentsServiceImpl::NotifyCurrentWindowTabLayoutChanged(',
  )
  assert.match(compactCanonical, /EmitCurrentWindowWebContentsChanged/)
  assert.match(compactCanonical, /increment_revision=\*\/false/)
  assert.doesNotMatch(compactCanonical, /PostDelayedTask/)

  const nativeBinding = readWorkspaceFile(
    'electron-dev/src/electron/shell/renderer/api/electron_api_web_contents_native.cc',
  )
  const closeBinding = sliceBetween(
    nativeBinding,
    'v8::Local<v8::Promise> CloseFastIfNoBeforeUnload_',
    'v8::Local<v8::Value> CloseTabsFastIfNoBeforeUnload_',
  )
  assert.match(closeBinding, /service_->CloseFastIfNoBeforeUnload\(/)
  assert.match(closeBinding, /ResolveWithValue\(/)

  const browserWindow = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_browser_window.cc',
  )
  assert.match(browserWindow, /closeBrowserTabFastIfNoBeforeUnload/)
  assert.match(browserWindow, /CommitFastCurrentWindowTabClose/)

  const holder = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc',
  )
  const release = sliceBetween(
    holder,
    'void WebContentsHolder::Release(',
    'void WebContentsHolder::Destroy(',
  )
  assert.match(release, /!holder->stashed_for_live_restore_/)
  const liveRestoreStash = sliceBetween(
    holder,
    'bool WebContentsHolder::StashForLiveRestoreClose(',
    'void WebContentsHolder::ResolveCloseRequest(',
  )
  assert.doesNotMatch(liveRestoreStash, /refcount_ = 0/)
  const restoreWindowSession = sliceBetween(
    holder,
    'WebContentsHolder::RestoreWindowSession(',
    'void WebContentsHolder::ResolveCloseRequest(',
  )
  assert.match(holder, /BrowserContextForPartition\(/)
  assert.match(restoreWindowSession, /restore_browser_context/)
  assert.match(restoreWindowSession, /GetBrowserContext\(\) !=\s*restore_browser_context/)

  const tabManager = readRepoFile('src/renderer/features/tabs/runtime/tab-manager.ts')
  assert.match(tabManager, /closeNativeActiveTabFast/)
  assert.match(tabManager, /browser-window-ipc/)
  assert.doesNotMatch(tabManager, /projectCompactNativeCloseAck/)
  assert.match(tabManager, /foldNativeSnapshotOrder/)
  const preload = readRepoFile('src/preload/lib/browser-shell.ts')
  assert.match(preload, /NATIVE_ACTIVE_TAB_CLOSE_FAST_CHANNEL/)
  assert.match(preload, /ipcRenderer\.invoke/)
  assert.match(preload, /NATIVE_ACTIVE_TAB_CLOSE_COMMITTED_EVENT/)
  assert.doesNotMatch(preload, /native-active-tab:close-fast-sync/)

  const shortcuts = readRepoFile('src/shared/shortcuts/contracts.ts')
  assert.match(shortcuts, /id: 'tabs\.close'[\s\S]*?target: 'main'/)

  const main = readRepoFile('src/main/index.ts')
  assert.match(main, /closeNativeActiveTabForShortcut/)
  assert.match(main, /main\.shortcut\.tabs\.close/)
  assert.match(main, /tab\.focused === true/)
  assert.match(main, /webContentsHandleId/)
  assert.match(main, /NATIVE_ACTIVE_TAB_CLOSE_COMMITTED_EVENT/)

  const runtimeSource = readRepoFile('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
  assert.match(closeService, /private adoptNativeActiveClose\(/)
  assert.match(closeService, /label: 'main-native-close-shortcut'/)
  assert.match(runtimeSource, /onNativeActiveCloseCommitted:/)

})

test('tab mutation benchmark applies identical gates to dev and packaged runtimes', () => {
  const benchmark = readRepoFile('scripts/radius-multitab-benchmark.mjs')
  const regression = readRepoFile('scripts/lib/tab-mutation-performance-regression.mjs')
  assert.match(benchmark, /--packaged-app <path>/)
  assert.match(benchmark, /seedPackagedBenchmarkUserData/)
  assert.match(benchmark, /RADIUS_SECURE_JSON_STORE_ALLOW_PACKAGED_PLAINTEXT_READ/)
  assert.match(benchmark, /runtimeKind: packagedExecutable \? 'package' : 'diagnostic'/)
  assert.match(benchmark, /target\.url\.startsWith\('file:'\)/)
  assert.match(benchmark, /maxNewtabFocusFrameP95Ms \?\?= TAB_COMMAND_FRAME_P95_BUDGET_MS/)
  assert.match(benchmark, /maxCloseFrameP95Ms \?\?= TAB_COMMAND_FRAME_P95_BUDGET_MS/)
  assert.match(benchmark, /maxBlockedCloseFailures \?\?= 0/)
  assert.match(regression, /'--post-open-dwell-ms', '2000'/)
})

test('print-preview hosting is main-owned without renderer polling or hydration', () => {
  const runtime = readRepoFile('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
  const main = readRepoFile('src/main/features/print/print-preview-surface.ts')
  assert.doesNotMatch(runtime, /hostNativePrintPreviewSurfaces/)
  assert.doesNotMatch(runtime, /hostPrintPreviewSurface/)
  assert.doesNotMatch(runtime, /waitForPrintPreviewSurfaceHandle/)
  assert.match(main, /ownerWindow\.on\('browser-tab-created', onTabEvent\)/)
  assert.match(main, /ownerWindow\.on\('browser-tab-navigated', onTabEvent\)/)
  assert.match(main, /ownerWindow\.on\('browser-tab-updated', onTabEvent\)/)
  assert.match(main, /setBrowserTabSurfaceHosted\?\.\(previewBrowserTabId, true\)/)
})

test('deferred canonical snapshots cannot overwrite a newer accepted create order', () => {
  const runtime = readRepoFile('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
  const presentationService = readRepoFile(
    'src/renderer/features/tabs/runtime/renderer-browser-presentation-service.ts',
  )
  const scheduler = sliceBetween(
    presentationService,
    '  schedule(\n',
    '  getNavigationHistory(',
  )
  assert.match(scheduler, /const currentProjection = currentBinding\.readAcceptedProjection\(\)/)
  assert.match(scheduler, /deferredSnapshot\.revision < currentProjection\.revision/)
  assert.match(scheduler, /orderedNumberListsEqual\([\s\S]*deferredSnapshot\.ids,[\s\S]*currentProjection\.ids/)
  assert.match(scheduler, /refreshTabPresentation\.deferredNativeSnapshotSuperseded/)
  assert.match(runtime, /rendererTabContentRuntimeService\.scheduleBrowserPresentationRefresh\(/)
})

test('native membership resolves the tab model in the holder BrowserContext', () => {
  const holder = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc',
  )
  const contextResolver = sliceBetween(
    holder,
    'BrowserWindowInterface* FindBrowserWindowInterfaceForEmbedderTabContext',
    'std::optional<std::vector<int32_t>> ComputeTabStripModelOrderForEmbedder',
  )
  assert.match(contextResolver, /ComputeTabOrderForEmbedder\(embedder\)/)
  assert.match(contextResolver, /candidate_contents->GetBrowserContext\(\)/)
  assert.match(contextResolver, /FindRegisteredBrowserWindowsForContext/)
  assert.match(contextResolver, /browser_window->GetSessionID\(\) == session_id/)

  const resolver = sliceBetween(
    holder,
    'BrowserWindowInterface* GetBrowserWindowInterfaceForEmbedder',
    'bool IsTabStripModelAuthoritativeForEmbedder',
  )
  assert.match(resolver, /FindBrowserWindowInterfaceForEmbedderTabContext/)
  assert.doesNotMatch(resolver, /BrowserWindowInterface::FromSessionID/)
})

test('native create bursts batch extension projection without coalescing tab events', () => {
  const holder = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc',
  )
  assert.match(
    holder,
    /PostTask\([\s\S]{0,1200}NotifyTabsCreated\(\s*restored_web_contents\)/,
  )
  assert.doesNotMatch(
    holder,
    /for \(int32_t wc_id : result\.restored_ids\)[\s\S]{0,500}NotifyTabCreated/,
  )

  const router = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/extensions/electron_extension_tab_event_router.cc',
  )
  const singleton = sliceBetween(
    router,
    'void ElectronExtensionTabEventRouter::NotifyTabCreated',
    'void ElectronExtensionTabEventRouter::NotifyTabsCreated',
  )
  assert.match(singleton, /NotifyTabsCreated\(\{web_contents\}\)/)

  const batch = sliceBetween(
    router,
    'void ElectronExtensionTabEventRouter::NotifyTabsCreated',
    'void ElectronExtensionTabEventRouter::NotifyTabUpdated',
  )
  assert.equal(
    batch.match(/GetExtensionTabsForBrowserContext/g)?.length,
    1,
    'each BrowserContext inventory is built once per create burst',
  )
  assert.equal(
    batch.match(/RefreshExtensionWindowControllers/g)?.length,
    1,
    'window controllers are refreshed once per create burst',
  )
  assert.match(
    batch,
    /for \(content::WebContents\* contents : web_contents\)[\s\S]{0,1800}DispatchEvent\(browser_context, events::TABS_ON_CREATED/,
  )
  assert.match(batch, /WillDispatchTabCreatedEvent, info/)

  const extensionObserver = readWorkspaceFile(
    'electron-dev/src/extensions/browser/extension_web_contents_observer.cc',
  )
  assert.match(
    extensionObserver,
    /SessionTabHelper::FromWebContents\(web_contents\(\)\)[\s\S]{0,120}ListenToWindowIdChangesFrom\(helper\)/,
  )
  const chromiumPatchList = readWorkspaceFile(
    'electron-dev/src/electron/patches/chromium/.patches',
  )
  assert.match(
    chromiumPatchList,
    /refactor_allow_extension_webcontentsobserver_after_sessiontabhelper\.patch/,
  )
})

test('BrowserWindow snapshot serialization reads attached native identity in O(1)', () => {
  const browserWindow = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_browser_window.cc',
  )
  const identity = sliceBetween(
    browserWindow,
    'BrowserTabIdentity GetBrowserTabIdentity',
    'BrowserTabMediaCaptureSnapshot BrowserTabMediaCaptureSnapshotFromWebContents',
  )
  assert.match(identity, /EnsureExtensionTabIdentity/)
  assert.match(identity, /SessionTabHelper::FromWebContents/)
  assert.match(identity, /helper->session_id\(\)/)
  assert.match(identity, /helper->window_id\(\)/)
  assert.doesNotMatch(identity, /GetExtensionTabInfoForWebContents/)
  assert.doesNotMatch(identity, /GetExtensionTabsForBrowserContext/)
})

test('new-tab ACK and canonical reconciliation keep native membership separate from sparse handles', () => {
  const runtime = readRepoFile('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
  const handleResolver = sliceBetween(
    runtime,
    'function getCurrentWindowWebContentsHandlesById',
    'function resolveNativeTabGroupId',
  )
  assert.match(handleResolver, /rebindEventClient: options\.rebindEventClient \?\? false/)

  const ack = sliceBetween(
    runtime,
    'const adoptNativeTabMutationAck = React.useCallback',
    'const setTabDisplayMetadata = rendererTabDisplayMetadataStore.set',
  )
  assert.match(ack, /newlyActiveTabIds/)
  assert.match(ack, /getCurrentWindowWebContentsHandlesById\(\s*newlyActiveTabIds/)
  assert.match(ack, /manager\.foldNativeSnapshotOrder\(orderedTabIds, activeHandles \?\? \[\]\)/)
  assert.doesNotMatch(
    ack,
    /getCurrentWindowWebContentsHandlesById\(\s*orderedTabIds/,
  )
  assert.doesNotMatch(ack, /for \(const handle of nativeHandles\)/)
})

test('full snapshots can replace membership only from a complete native state tuple', () => {
  const electronRuntime = readWorkspaceFile(
    'electron-dev/src/electron/lib/renderer/web-contents/web-contents.ts',
  )
  const snapshotBuilder = sliceBetween(
    electronRuntime,
    'function createCurrentWindowSnapshot',
    'function emitCurrentWindowSnapshot',
  )
  assert.match(snapshotBuilder, /const membershipComplete = Boolean\(/)
  assert.match(snapshotBuilder, /nativeStatesById\.size === ids\.length/)
  assert.match(snapshotBuilder, /ids\.every\(\(id\) => nativeStatesById\.has\(id\)\)/)

  const storeProjection = sliceBetween(
    electronRuntime,
    'function updateTabStripStoreFromSnapshot',
    'const tabStripStore =',
  )
  assert.match(storeProjection, /!snapshot\.membershipComplete/)
  assert.match(storeProjection, /orderedCurrentWindowIdsEqual/)

  const runtime = readRepoFile('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
  const snapshotPolicy = readRepoFile(
    'src/renderer/features/tabs/runtime/renderer-native-tab-snapshot-policy.ts',
  )
  const snapshotObserver = sliceBetween(
    runtime,
    'const prepareNativeWindowSnapshotReconcile =',
    'const activeWebContents = getActiveWebContents()',
  )
  assert.match(snapshotPolicy, /const membershipSnapshotIncomplete = snapshot\.membershipComplete !== true/)
  assert.match(snapshotPolicy, /const membershipSnapshotTooOld = snapshot\.revision < state\.acceptedTabRevision/)
  assert.match(snapshotPolicy, /disposition = 'reject-membership'/)
  assert.match(snapshotObserver, /nativeWindowSnapshot\.membershipReplacementRejected/)
})

test('manager snapshot sync relies on the accepted native revision fence instead of create timers', () => {
  const runtime = readRepoFile('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
  const presentationService = readRepoFile(
    'src/renderer/features/tabs/runtime/renderer-browser-presentation-service.ts',
  )
  const managerSubscription = sliceBetween(
    presentationService,
    '  private handleManagerSnapshot(',
    '  private scheduleFrameRefresh(',
  )
  assert.match(managerSubscription, /shouldSyncBrowserPresentationImmediately/)
  assert.match(managerSubscription, /this\.scheduleFrameRefresh\(owner, generation, 'manager-snapshot'\)/)
  assert.match(managerSubscription, /reason: 'background-manager-snapshot'/)
  assert.doesNotMatch(managerSubscription, /pendingNativeCreateAckTabIdsRef/)
  assert.doesNotMatch(managerSubscription, /nativeCreateAckMirrorBehind/)
  const sourceSubscriptions = sliceBetween(
    presentationService,
    '  bind(owner: object, binding: RendererBrowserPresentationRuntimeBinding): void {',
    '  refresh(\n',
  )
  assert.match(sourceSubscriptions, /binding\.manager\.subscribe/)
  assert.match(sourceSubscriptions, /binding\.workspaceModel\.subscribe/)
  assert.match(sourceSubscriptions, /this\.displayMetadata\.subscribe/)
  assert.match(sourceSubscriptions, /scheduleFrameRefresh\(owner, generation, 'tab-display-metadata-version'\)/)
  assert.doesNotMatch(runtime, /previousManagerSnapshotRef/)
  assert.doesNotMatch(runtime, /tabDisplayMetadataSnapshot/)
})

test('performance harness verifies replacement prewarm before a follow-up Cmd+T', () => {
  const benchmark = readRepoFile('scripts/radius-multitab-benchmark.mjs')
  assert.match(benchmark, /--blank-create-followup-delay-ms/)
  assert.match(benchmark, /warmNewtab\.availability\.changed/)
  assert.match(benchmark, /refillReadyBeforeCreate/)
  assert.match(benchmark, /keeperReady/)
  assert.match(benchmark, /outcome === 'adopted'/)
})

test('blank-create frame sampling ends with the in-page mutation settle boundary', () => {
  const benchmark = readRepoFile('scripts/radius-multitab-benchmark.mjs')
  const blankCreate = sliceBetween(
    benchmark,
    'async function runHostBlankCreateBenchmark',
    'async function runChatFocusScenario',
  )
  assert.match(
    blankCreate,
    /await window\.__browserShellBenchmark\.runShortcut[\s\S]*?sampler\.collect\(\)[\s\S]*?return \{ snapshot, collected \}/,
  )
  assert.match(blankCreate, /const collected = createResult\?\.collected/)
  assert.match(blankCreate, /const beforeSnapshot = await hostClient\.evaluate/)
  assert.match(blankCreate, /beforeSnapshot,/)
  assert.match(blankCreate, /Number\(collected\?\.tailMs\) > 0/)
  assert.match(blankCreate, /await hostClient\.send\('Page\.bringToFront'\)/)
  assert.match(blankCreate, /foregroundState\?\.visibilityState !== 'visible'/)
  assert.match(blankCreate, /visibilityChanges: Array\.isArray\(collected\?\.visibilityChanges\)/)
  const frameSampler = sliceBetween(
    benchmark,
    'function installFrameSamplerScript',
    'function collectFrameSamplerScript',
  )
  assert.match(frameSampler, /document\.addEventListener\('visibilitychange'/)
  assert.match(frameSampler, /visibilityStateAtStart/)
  assert.match(frameSampler, /visibilityStateAtCollect/)
  assert.doesNotMatch(
    blankCreate,
    /const collected = await hostClient\.evaluate\(collectFrameSamplerScript/,
  )
  assert.match(blankCreate, /event\.name\.startsWith\('addressBar\.'\)/)
  assert.match(blankCreate, /BLANK_CREATE_INTERACTION_FRAME_WINDOW_MS/)
  assert.match(blankCreate, /interactionFrameDurations\(/)
  assert.match(blankCreate, /sampleFrameSummary: summarizeFrames\(fullSampleFrames\)/)
})

test('performance harness enforces resolver frame gates and tab-command correctness', () => {
  const benchmark = readRepoFile('scripts/radius-multitab-benchmark.mjs')
  assert.match(benchmark, /async function availablePort\(\)/)
  assert.match(benchmark, /server\.listen\(0, '127\.0\.0\.1'/)
  assert.doesNotMatch(benchmark, /function uniquePort\(/)
  assert.match(benchmark, /TAB_COMMAND_FRAME_P95_BUDGET_MS = 50/)
  assert.match(benchmark, /TAB_COMMAND_FRAME_P99_BUDGET_MS = 80/)
  assert.match(benchmark, /maxBlankCreateFrameP95Ms \?\?= TAB_COMMAND_FRAME_P95_BUDGET_MS/)
  assert.match(benchmark, /hostBlankCreate\.frameSummary\.p95Ms/)
  assert.match(benchmark, /hostBlankCreate\.frameSummary\.p99Ms/)
  assert.match(benchmark, /hostCloseActive\.frameSummary\.p95Ms/)
  assert.match(benchmark, /hostCloseActive\.correctnessFailures/)
  assert.match(benchmark, /hostNewTabFocus\.correctnessFailures/)
  assert.match(benchmark, /--probe-recently-closed-restore/)
  assert.match(benchmark, /--enable-warm-newtab/)
  assert.match(benchmark, /hostRecentlyClosedRestore\.correctnessFailures/)
  assert.match(benchmark, /restoredSameTabId/)
  assert.match(benchmark, /restoredFreshTabId/)
  assert.match(benchmark, /restoreTokenConsistency/)
  assert.match(benchmark, /restoredIdentityMatchesPolicy/)
  assert.match(
    benchmark,
    /const restoredIdentityMatchesPolicy = recordedRestoreToken\s+\? restoredSameTabId\s+: restoredFreshTabId/,
  )
  assert.match(benchmark, /missing required sample/)
  assert.match(benchmark, /stressCloseActiveTabs/)
  assert.match(benchmark, /macos-omnibox-overlay-probe\.swift/)
  assert.match(benchmark, /addressBar\.nativeOmnibar\.start/)

  const tabsContext = readRepoFile('src/renderer/features/tabs/context/tabs-context.tsx')
  assert.match(tabsContext, /cardinalitySettled && closedTabSettled && successorSettled/)
})

test('close benchmark observes the production React commit boundary', () => {
  const frameShell = readRepoFile('src/renderer/features/shell/components/browser-shell-frame-shell.tsx')
  const benchmark = readRepoFile('scripts/radius-multitab-benchmark.mjs')
  const regression = readRepoFile('scripts/lib/tab-mutation-performance-regression.mjs')

  assert.match(frameShell, /React\.useLayoutEffect\(\(\) => \{[\s\S]*recordBenchmarkEvent\('browserFrame\.commit'/)
  assert.match(benchmark, /event\.name\.startsWith\('browserFrame\.commit'\)/)
  assert.match(benchmark, /__radiusHostCloseConvergenceFrameBenchmark/)
  assert.match(benchmark, /convergenceFrameSummary/)
  assert.match(regression, /reactCommitLagP95Ms: phaseLagP95/)
  assert.match(regression, /nativeWindowChanged\.event\.label\.main_shortcut_tabs_close/)
  assert.match(regression, /observerEvents !== command\.nativeMutationBatches/)
  assert.match(regression, /snapshotEventCount must include final canonical convergence/)
})
