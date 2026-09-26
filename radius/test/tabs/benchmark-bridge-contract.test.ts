import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { resolveElectronSourcePath } from '../helpers/electron-source.ts'

const electronSourceRoot = process.env.INSPECTOR_ELECTRON_SRC_ROOT

function readElectronSource(relativePath: string): string {
  const source = electronSourceRoot
    ? resolve(electronSourceRoot, relativePath)
    : new URL(`../../../electron-dev/src/${relativePath}`, import.meta.url)
  return readFileSync(source, 'utf8')
}

const tabsContextSource = readFileSync(
  new URL('../../src/renderer/features/tabs/context/tabs-context.tsx', import.meta.url),
  'utf8',
)
const benchmarkBridgeSource = readFileSync(
  new URL(
    '../../src/renderer/features/tabs/hooks/use-browser-shell-benchmark-bridge.ts',
    import.meta.url,
  ),
  'utf8',
)
const packageJson = JSON.parse(
  readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
)
const tabsContextRuntimeSource = benchmarkBridgeSource
const globalsSource = readFileSync(
  new URL('../../src/renderer/global.d.ts', import.meta.url),
  'utf8',
)
const nativeTabMutationAckServiceSource = readFileSync(
  new URL(
    '../../src/renderer/features/tabs/runtime/renderer-native-tab-mutation-ack-service.ts',
    import.meta.url,
  ),
  'utf8',
)
const newtabFocusServiceSource = readFileSync(
  new URL(
    '../../src/renderer/features/tabs/runtime/renderer-newtab-focus-service.ts',
    import.meta.url,
  ),
  'utf8',
)
const appSource = readFileSync(
  new URL('../../src/renderer/app/App.tsx', import.meta.url),
  'utf8',
)
const browserFrameSource = readFileSync(
  new URL('../../src/renderer/features/shell/components/browser-frame.tsx', import.meta.url),
  'utf8',
)
const browserShellFrameShellSource = readFileSync(
  new URL('../../src/renderer/features/shell/components/browser-shell-frame-shell.tsx', import.meta.url),
  'utf8',
)
const browserSplitLayoutSource = readFileSync(
  new URL('../../src/renderer/features/shell/components/browser-split-layout.tsx', import.meta.url),
  'utf8',
)
const browserSplitBranchSource = readFileSync(
  new URL('../../src/renderer/features/shell/components/browser-split-branch.tsx', import.meta.url),
  'utf8',
)
const browserCellContentSource = readFileSync(
  new URL('../../src/renderer/features/shell/components/browser-cell-content.tsx', import.meta.url),
  'utf8',
)
const browserCellTopBarSource = readFileSync(
  new URL('../../src/renderer/features/shell/components/browser-cell-top-bar.tsx', import.meta.url),
  'utf8',
)
const browserSplitCellSource = readFileSync(
  new URL('../../src/renderer/features/shell/components/browser-split-cell.tsx', import.meta.url),
  'utf8',
)
const browserTopBarSource = readFileSync(
  new URL('../../src/renderer/features/shell/components/browser-top-bar.tsx', import.meta.url),
  'utf8',
)
const addressBarSource = readFileSync(
  new URL('../../src/renderer/features/navigation/components/address-bar.tsx', import.meta.url),
  'utf8',
)
const omniboxLocalScopeServiceSource = readFileSync(
  new URL('../../src/renderer/features/navigation/services/renderer-omnibox-local-scope-service.ts', import.meta.url),
  'utf8',
)
const omniboxSubmissionServiceSource = readFileSync(
  new URL('../../src/renderer/features/navigation/services/renderer-omnibox-submission-service.ts', import.meta.url),
  'utf8',
)
const permissionPromptsSource = readFileSync(
  new URL('../../src/renderer/features/permissions/use-permission-prompts.ts', import.meta.url),
  'utf8',
)
const browserCellActionsSource = readFileSync(
  new URL('../../src/renderer/features/shell/hooks/use-browser-cell-actions.ts', import.meta.url),
  'utf8',
)
const browserShellFrameSessionSource = readFileSync(
  new URL('../../src/renderer/features/shell/hooks/use-browser-shell-frame-session.ts', import.meta.url),
  'utf8',
)
const bookmarkStateSource = readFileSync(
  new URL('../../src/renderer/features/bookmarks/hooks/use-bookmark-state.ts', import.meta.url),
  'utf8',
)
const contentViewportSource = readFileSync(
  new URL('../../src/renderer/features/contentview/components/content-viewport.tsx', import.meta.url),
  'utf8',
)
const contentViewHostServiceSource = readFileSync(
  new URL('../../src/renderer/features/contentview/runtime/renderer-contentview-host-service.ts', import.meta.url),
  'utf8',
)
const contentviewRuntimeSource = readFileSync(
  new URL('../../src/renderer/features/tabs/hooks/use-contentview-runtime.ts', import.meta.url),
  'utf8',
)
const benchmarkDiagnosticsSource = readFileSync(
  new URL('../../src/renderer/features/tabs/lib/benchmark-diagnostics.ts', import.meta.url),
  'utf8',
)
const benchmarkPermissionPolicySource = readFileSync(
  new URL('../../src/renderer/features/tabs/lib/benchmark-permission-policy.ts', import.meta.url),
  'utf8',
)
const tabsBarSource = readFileSync(
  new URL('../../src/renderer/features/tabs/components/tabs-bar.tsx', import.meta.url),
  'utf8',
)
const tabsSidebarSource = readFileSync(
  new URL('../../src/renderer/features/tabs/components/tabs-sidebar.tsx', import.meta.url),
  'utf8',
)
const tabHoverCardActionsSource = readFileSync(
  new URL('../../src/renderer/features/tabs/hooks/use-tab-hover-card-actions.ts', import.meta.url),
  'utf8',
)
const tabFinderTargetStateSource = readFileSync(
  new URL('../../src/renderer/features/tabs/hooks/use-tab-finder-target-state.ts', import.meta.url),
  'utf8',
)
const chatHostSource = readFileSync(
  new URL('../../src/renderer/features/chat/host/browser-shell-chat-host.tsx', import.meta.url),
  'utf8',
)
const chatPanelContextSource = readFileSync(
  new URL('../../src/renderer/features/chat/context/chat-panel-context.tsx', import.meta.url),
  'utf8',
)
const horizontalLayoutStateSource = readFileSync(
  new URL('../../src/renderer/features/tabs/hooks/use-horizontal-layout-state.ts', import.meta.url),
  'utf8',
)
const horizontalDragGeometrySource = readFileSync(
  new URL('../../src/renderer/features/tabs/hooks/use-horizontal-drag-geometry.ts', import.meta.url),
  'utf8',
)
const horizontalTabSlotEntriesSource = readFileSync(
  new URL('../../src/renderer/features/tabs/lib/horizontal-tab-slot-entries.ts', import.meta.url),
  'utf8',
)
const benchmarkSource = readFileSync(
  new URL('../../scripts/radius-multitab-benchmark.mjs', import.meta.url),
  'utf8',
)
const electronContentViewElementSource = readElectronSource(
  'electron/lib/renderer/content-view/content-view-element.ts',
)
const webContentsHolderSource = readElectronSource(
  'electron/shell/browser/api/electron_api_web_contents_holder.cc',
)
const viewportSource = readElectronSource(
  'electron/shell/browser/api/electron_api_viewport.cc',
)

test('Radius multitab benchmark bridge is gated behind the test bridge flag', () => {
  assert.match(benchmarkBridgeSource, /window\.browserShell\.isTestBridgeEnabled/)
  assert.match(benchmarkBridgeSource, /window\.__browserShellBenchmark = bridge/)
  assert.match(benchmarkBridgeSource, /delete window\.__browserShellBenchmark/)
  assert.match(benchmarkBridgeSource, /openTabSet/)
  assert.match(
    benchmarkBridgeSource,
    /reachedExpectedUrl = !expectedUrl \|\| wc\.url === expectedUrl[\s\S]*reachedExpectedUrl && !wc\.loading/,
    'openTabSet must not treat the previous settled page as the requested navigation',
  )
  assert.match(
    benchmarkBridgeSource,
    /waitForBenchmarkTabLoad\(runtime, tabId, timeoutMs, expectedUrl\)/,
    'openTabSet must pass each requested URL into its load readiness check',
  )
  assert.match(benchmarkBridgeSource, /applyBenchmarkPermissionPolicy/)
  assert.match(benchmarkBridgeSource, /permissionPolicyResult/)
  assert.match(benchmarkBridgeSource, /forceNewActive/)
  assert.match(benchmarkBridgeSource, /openBlankTabs/)
  assert.match(benchmarkBridgeSource, /runShortcut/)
  assert.match(benchmarkBridgeSource, /focusTab/)
  assert.match(
    benchmarkBridgeSource,
    /runtimeRef\.current\.switchTab\(tabId, \{[\s\S]*forceFocus: options\?\.forceFocus/,
    'benchmark focusTab must exercise the same forced activation used by Ctrl+Tab commits',
  )
  assert.match(benchmarkBridgeSource, /attachProjectToNewtab/)
  assert.match(benchmarkBridgeSource, /attachProjectToBrowserTabAndGroupRef/)
  assert.match(benchmarkBridgeSource, /detachProjectFromBrowserTabAndGroupRef/)
  assert.match(benchmarkBridgeSource, /addTabToGroupRightFromUi/)
  assert.match(benchmarkBridgeSource, /moveTabToSidebarSlot/)
  assert.match(benchmarkBridgeSource, /splitActiveWithTabs/)
  assert.match(benchmarkBridgeSource, /focusSplitCell/)
  assert.match(benchmarkBridgeSource, /closeActiveTabs/)
  assert.match(benchmarkBridgeSource, /before\.length <= 1[\s\S]*after\.some\(\(tab\) => tab\.tabId === closedTabId\)/)
  assert.match(benchmarkBridgeSource, /benchmarkActiveSplitLeaves/)
  assert.match(benchmarkBridgeSource, /flattenLeaves/)
  assert.match(benchmarkBridgeSource, /clearDiagnostics/)
  assert.match(benchmarkBridgeSource, /diagnostics/)
  assert.match(benchmarkBridgeSource, /beginInteractionTrace/)
  assert.match(benchmarkBridgeSource, /endInteractionTrace/)
  assert.match(benchmarkBridgeSource, /setProfilerEnabled/)
  assert.match(benchmarkBridgeSource, /nativeBrowserShellTabsSource\.getSnapshot\(\)/)
  assert.doesNotMatch(benchmarkBridgeSource, /runtime\.browser\.tabs/)
  assert.match(tabsContextSource, /useBrowserShellBenchmarkBridge\(runtime, \{/)
  assert.doesNotMatch(tabsContextSource, /window\.__browserShellBenchmark = bridge/)
  assert.match(tabsContextRuntimeSource, /window\.browserShell\.isTestBridgeEnabled/)
  assert.match(tabsContextRuntimeSource, /window\.__browserShellBenchmark = bridge/)
  assert.match(tabsContextRuntimeSource, /delete window\.__browserShellBenchmark/)
})

test('Radius multitab benchmark bridge has a typed global contract', () => {
  assert.match(globalsSource, /interface BrowserShellBenchmarkBridge/)
  assert.match(globalsSource, /openTabSet/)
  assert.match(globalsSource, /permissionPolicy\?: 'default' \| 'block'/)
  assert.match(globalsSource, /forceNewActive/)
  assert.match(globalsSource, /openBlankTabs/)
  assert.match(globalsSource, /runShortcut/)
  assert.match(globalsSource, /BrowserShellBenchmarkSplitLeafSnapshot/)
  assert.match(globalsSource, /BrowserShellBenchmarkSplitResponse/)
  assert.match(globalsSource, /splitActiveWithTabs/)
  assert.match(globalsSource, /focusSplitCell/)
  assert.match(globalsSource, /attachProjectToNewtab/)
  assert.match(globalsSource, /detachProjectFromNewtab/)
  assert.match(globalsSource, /addTabToGroupRightFromUi/)
  assert.match(globalsSource, /moveTabToSidebarSlot/)
  assert.match(globalsSource, /closeActiveTabs/)
  assert.match(globalsSource, /pwaToolbarSnapshot/)
  assert.match(tabsContextRuntimeSource, /rendererPwaToolbarService\.getSnapshotForTab\(tabId\)/)
  assert.match(globalsSource, /BrowserShellBenchmarkDiagnosticEvent/)
  assert.match(globalsSource, /clearDiagnostics/)
  assert.match(globalsSource, /diagnostics/)
  assert.match(globalsSource, /beginInteractionTrace/)
  assert.match(globalsSource, /endInteractionTrace/)
  assert.match(globalsSource, /setProfilerEnabled/)
  assert.match(globalsSource, /interface Window/)
  assert.match(globalsSource, /__browserShellBenchmark\?: BrowserShellBenchmarkBridge/)
  assert.match(globalsSource, /__browserShellBenchmarkDiagnostics\?: BrowserShellBenchmarkDiagnosticsStore/)
  assert.match(globalsSource, /__browserShellBenchmarkDiagnosticsEnabled\?: boolean/)
  assert.match(globalsSource, /__browserShellBenchmarkDebugLogEnabled\?: boolean/)
  assert.match(globalsSource, /__browserShellBenchmarkDebugLogRunId\?: string/)
  assert.match(benchmarkPermissionPolicySource, /BENCHMARK_BLOCKED_PERMISSION_TYPES/)
  assert.match(benchmarkPermissionPolicySource, /contentSettings\.setDefault/)
  assert.match(benchmarkPermissionPolicySource, /contentSettings\.getDefault/)
  assert.match(benchmarkPermissionPolicySource, /requires native webContents\.contentSettings/)
})

test('Radius multitab benchmark records whether native panes still mount DOM contentviews', () => {
  assert.match(benchmarkSource, /function collectHostDomSnapshot\(hostClient\)/)
  assert.match(benchmarkSource, /document\.querySelectorAll\('contentview'\)\.length/)
  assert.match(benchmarkSource, /\[data-native-renderer-surface\]/)
  assert.match(benchmarkSource, /\.browser-split-node/)
  assert.match(benchmarkSource, /\.browser-split-child/)
  assert.match(benchmarkSource, /\.browser-split-content/)
  assert.match(benchmarkSource, /\[data-native-browser-top-bar\]/)
  assert.match(benchmarkSource, /\[data-native-address-bar-surface\]/)
  assert.match(benchmarkSource, /nativeToolbarSpacerCount/)
  assert.match(benchmarkSource, /hostDomAfterSplit/)
  assert.match(benchmarkSource, /hostDomAfterTyping/)
  assert.match(benchmarkSource, /hostDom: run\.hostDom/)
})

test('split fullscreen accepts BrowserWindow viewport ownership without a DOM pane owner', () => {
  assert.match(benchmarkSource, /nativeViewportOwnershipReady/)
  assert.match(benchmarkSource, /browserWindowViewportReady/)
  assert.match(benchmarkSource, /presentationOwner: browserWindowViewportReady/)
  assert.match(benchmarkSource, /'browser-window-viewport'/)
})

test('tab performance diagnostics are automatic in local dev and stream high-value interaction events', () => {
  assert.match(benchmarkDiagnosticsSource, /import\.meta\.env\.DEV === true/)
  assert.match(benchmarkDiagnosticsSource, /TAB_PERFORMANCE_DEBUG_LOG_RUN_ID = 'radius-tab-performance'/)
  assert.match(benchmarkDiagnosticsSource, /TAB_PERFORMANCE_DEBUG_LOG_FLUSH_DELAY_MS = 25/)
  assert.match(benchmarkDiagnosticsSource, /window\.__browserShellBenchmarkProfilerEnabled = true/)
  assert.match(benchmarkDiagnosticsSource, /location: 'tab-performance'/)
  assert.match(benchmarkDiagnosticsSource, /message: 'tab-performance\.events'/)
  assert.match(benchmarkDiagnosticsSource, /pendingTabPerformanceDebugLogEvents\.push/)
  assert.match(benchmarkDiagnosticsSource, /name\.startsWith\('shortcut\.tabs\.'\)/)
  assert.match(benchmarkDiagnosticsSource, /name\.startsWith\('createActiveTab\.'\)/)
  assert.match(benchmarkDiagnosticsSource, /name\.startsWith\('closeActiveTab\.'\)/)
  assert.match(benchmarkDiagnosticsSource, /name\.startsWith\('tabManager\.createActiveTab\.'\)/)
  assert.match(benchmarkDiagnosticsSource, /name\.startsWith\('tabManager\.closeActiveTab\.'\)/)
  assert.match(benchmarkDiagnosticsSource, /recordTabPerformanceDebugLog\(name, atMs, eventDetail\)/)
  assert.match(benchmarkDiagnosticsSource, /recordTabPerformanceDebugLog\(name, startedAtMs, eventDetail, durationMs\)/)
  assert.match(permissionPromptsSource, /permissionPrompt\.requested/)
  assert.match(permissionPromptsSource, /permissionPrompt\.requestToPending/)
  assert.match(permissionPromptsSource, /permissionPrompt\.requestToPopover/)
  assert.match(permissionPromptsSource, /permissionPrompt\.resolved/)
})

test('native new-tab shortcut paints from the compact ACK and converges through one canonical snapshot reducer', () => {
  assert.doesNotMatch(contentviewRuntimeSource, /adoptNativeNewTabShortcutAppend/)
  assert.match(contentviewRuntimeSource, /typeof namespace\.fromIds === 'function'/)
  assert.match(contentviewRuntimeSource, /namespace\.fromIds\(webContentsIds, \{/)
  assert.match(contentviewRuntimeSource, /assumeInCurrentWindow: true/)
  assert.doesNotMatch(contentviewRuntimeSource, /for \(const id of webContentsIds\)[\s\S]{0,800}namespace\.fromId\(id/)
  assert.match(contentviewRuntimeSource, /isNativeTabMaterializedCause/)
  assert.match(contentviewRuntimeSource, /nativeWindowChanged\.event\.nativeTabMaterialized/)
  assert.match(nativeTabMutationAckServiceSource, /onCurrentWindowTabMutationAck\(listener\)/)
  assert.match(contentviewRuntimeSource, /nativeTabMutationAck: \{[\s\S]*?onAck: adoptNativeTabMutationAck/)
  assert.match(contentviewRuntimeSource, /workspaceModel\.foldNativeCommit\(\{[\s\S]*ids: orderedTabIds/)
  assert.match(contentviewRuntimeSource, /nativeWindowChanged\.awaitingCompleteSnapshot/)
  assert.doesNotMatch(
    contentviewRuntimeSource,
    /if \(!adoptedNewTabAppend\) \{[\s\S]{0,400}reconcileNativeWindowHandles\(/,
  )
  assert.doesNotMatch(contentviewRuntimeSource, /nativeWindowChanged\.fastNewTabAppend/)
  assert.match(
    contentviewRuntimeSource,
    /scheduleAcceptedNewTabAddressBarFocus\(\s*activeTabId,\s*ack\.cause\.operationId,\s*'native-tab-create-ack',\s*\)/,
  )
  assert.match(newtabFocusServiceSource, /focusedSession\.requestFocus\(targetTabId\)/)
  assert.match(globalsSource, /activeWebContentsId\?: number/)
  assert.match(contentviewRuntimeSource, /nativeWindowSnapshot\.alreadyFoldedSkipped/)
  assert.match(contentviewRuntimeSource, /getFoldedNativeSnapshotRevision\(\)/)
  assert.doesNotMatch(contentviewRuntimeSource, /nativeWindowSnapshot\.acceptedIdsEchoSkipped/)
  assert.doesNotMatch(contentviewRuntimeSource, /orderedNumberListsEqual\(snapshot\.ids, acceptedIds\)/)
  assert.match(newtabFocusServiceSource, /focusedSession\.requestFocus\(targetTabId\)/)
  const forkWebContentsSource = readElectronSource(
    'electron/lib/renderer/web-contents/web-contents.ts',
  )
  const forkHolderSource = readElectronSource(
    'electron/shell/browser/api/electron_api_web_contents_holder.cc',
  )
  assert.doesNotMatch(forkWebContentsSource, /shouldSuppressCurrentWindowSnapshotForCause/)
  assert.doesNotMatch(forkWebContentsSource, /currentWindowLastDispatchedIds/)
  assert.doesNotMatch(forkWebContentsSource, /shouldSuppressUnchangedNativeCurrentWindowSnapshot/)
  assert.match(forkWebContentsSource, /tabGroupsJson: typeof event\.tabGroupsJson === 'string'/)
  assert.match(forkWebContentsSource, /nativeGroups \?\? \(handles\.length > 0/)
  assert.match(forkWebContentsSource, /activeWebContentsIdValue = record\.activeWebContentsId \?\? record\.activeTabId/)
  assert.match(forkHolderSource, /CurrentWindowCauseJsonWithActiveWebContentsId/)
  assert.match(forkHolderSource, /cause\.Set\("source", "restore"\)/)
  assert.match(forkHolderSource, /cause\.Set\("activeWebContentsId", active_web_contents_id\)/)
  assert.match(forkHolderSource, /const int32_t acknowledged_active_wc_id[\s\S]*CurrentWindowCauseJsonWithActiveWebContentsId\(\s*options\.current_window_cause_json, acknowledged_active_wc_id\)/)
  const materializeStart = forkHolderSource.indexOf('bool WebContentsHolder::MaterializeLightweightTab')
  assert.notEqual(materializeStart, -1)
  const materializeEnd = forkHolderSource.indexOf('std::string WebContentsHolder::GetTabLayoutJsonForEmbedder', materializeStart)
  assert.notEqual(materializeEnd, -1)
  const materializeSource = forkHolderSource.slice(materializeStart, materializeEnd)
  assert.match(materializeSource, /auto\* holder = FromId\(wc_id\)[\s\S]*if \(!HolderIsLive\(holder\)\)/)
  assert.match(materializeSource, /holder->EnsureBrowserTabServicesInitialized\(\)/)
  assert.doesNotMatch(materializeSource, /ScopedCurrentWindowNotificationSuppression/)
  assert.doesNotMatch(materializeSource, /"label":"tab\.materialized"/)
  assert.doesNotMatch(materializeSource, /std::make_unique<WebContentsHolder>/)
})

test('active tab switching batches renderer-shell state updates', () => {
  assert.match(contentviewRuntimeSource, /unstable_batchedUpdates/)
  assert.match(contentviewRuntimeSource, /switchTab\.stageActiveTabCursor/)
  assert.match(contentviewRuntimeSource, /switchTab\.noopActive/)
  assert.match(contentviewRuntimeSource, /switchTab\.foldWorkspaceSplits\.reducer/)
  assert.doesNotMatch(contentviewRuntimeSource, /switchTab\.setBrowserActiveSummary\.reducer/)
  assert.doesNotMatch(contentviewRuntimeSource, /setBrowserActiveSummaryForSwitch/)
  assert.doesNotMatch(contentviewRuntimeSource, /ACTIVE_SWITCH_SYNC_QUIET_MS/)
  assert.match(contentviewRuntimeSource, /activeWebContents\.observeState\.browserUpdate\.reducer/)
  assert.match(contentviewRuntimeSource, /activeWebContents\.observeState\.browserUpdate\.changed/)
  assert.doesNotMatch(contentviewRuntimeSource, /activeWebContents\.observeState\.browserUpdate\.summaryDeferred/)
  assert.doesNotMatch(contentviewRuntimeSource, /quietWindow && summaryChanged && !tabChanged/)
  assert.match(contentviewRuntimeSource, /prev\.tabs\.slice\(\)/)
  assert.doesNotMatch(contentviewRuntimeSource, /ACTIVE_SWITCH_NATIVE_HIGHLIGHT_QUIET_MS/)
  assert.doesNotMatch(contentviewRuntimeSource, /refreshTabPresentation\.syncNativeHighlightedTab/)
  assert.doesNotMatch(contentviewRuntimeSource, /schedulePostInteractionNativeHighlightSync/)
  assert.doesNotMatch(contentviewRuntimeSource, /nativeHighlight\.idleSync/)
  assert.doesNotMatch(contentviewRuntimeSource, /refreshTabPresentationRef\.current\(\{\}, undefined, \{ reason, syncNativeHighlight: true \}\)/)
  assert.match(contentviewRuntimeSource, /syncNativeHighlight: false/)
  assert.match(tabsContextSource, /activeTab\?\.url \?\? runtime\.browser\.currentUrl/)
  assert.match(benchmarkSource, /--split-active-with-background-count/)
  assert.match(benchmarkSource, /runHostSplitFocusBenchmark/)
  assert.match(benchmarkSource, /splitFocusP95/)
  assert.match(benchmarkSource, /runObservedTypingBenchmark/)
  assert.match(benchmarkSource, /hostTypingFrameP95/)
  assert.match(benchmarkSource, /hostTyping/)
  assert.match(benchmarkSource, /--trace-typing/)
  assert.match(benchmarkSource, /guestTypingTraceSummary/)
  assert.match(benchmarkSource, /buildGuestTraceAttribution/)
  assert.match(benchmarkSource, /guestTypingAttribution/)
  assert.match(benchmarkSource, /third-party-ad-analytics/)
  assert.match(benchmarkSource, /thirdPartyResourceCount/)
  assert.match(benchmarkSource, /thirdPartyAdishResourceCount/)
  assert.match(benchmarkSource, /resourceHostSummary/)
  assert.match(benchmarkSource, /resourceTypeSummary/)
  assert.match(benchmarkSource, /iframeDetails/)
  assert.match(benchmarkSource, /resource-host:/)
  assert.match(benchmarkSource, /resource-type:/)
  assert.match(benchmarkSource, /createPhaseTimeline/)
  assert.match(benchmarkSource, /withPhase/)
  assert.match(benchmarkSource, /summarizeStderrEvents/)
  assert.match(benchmarkSource, /stderrPhaseSummary/)
  assert.match(benchmarkSource, /stderr-phase:/)
  assert.match(benchmarkSource, /surface-frame-sink:/)
  assert.match(benchmarkSource, /surfaceMatchForFrameSink/)
  assert.match(benchmarkSource, /classifySurfaceChurnSource/)
  assert.match(benchmarkSource, /classifySurfaceLifecycleCandidate/)
  assert.match(benchmarkSource, /classifySurfacePolicyTarget/)
  assert.match(benchmarkSource, /normalizeNativeVisibleUnfocusedLifecycle/)
  assert.match(benchmarkSource, /surfaceBySource/)
  assert.match(benchmarkSource, /surfacePolicySummaryForConsole/)
  assert.match(benchmarkSource, /surfaceLifecycleCandidate/)
  assert.match(benchmarkSource, /candidateLifecycleCount/)
  assert.match(benchmarkSource, /protectedLifecycleCount/)
  assert.match(benchmarkSource, /nativeCandidateLifecycleCount/)
  assert.match(benchmarkSource, /nativeProtectedLifecycleCount/)
  assert.match(benchmarkSource, /targetLifecycleCount/)
  assert.match(benchmarkSource, /blockedByNativeLifecycleCount/)
  assert.match(benchmarkSource, /nativeLifecycleActionCounts/)
  assert.match(benchmarkSource, /nativeLifecycleReasonCounts/)
  assert.match(benchmarkSource, /policyTargetActionCounts/)
  assert.match(benchmarkSource, /target-source-and-native-eligible/)
  assert.match(benchmarkSource, /candidate-visible-unfocused-ad-media/)
  assert.match(benchmarkSource, /candidate-visible-unfocused-third-party/)
  assert.match(benchmarkSource, /surface-source:/)
  assert.match(benchmarkSource, /surfaceSourceTop=/)
  assert.match(benchmarkSource, /sumSurfaceSourceField/)
  assert.match(benchmarkSource, /compareModePairs/)
  assert.match(benchmarkSource, /mode-compare iteration=/)
  assert.match(benchmarkSource, /candidateSurface=/)
  assert.match(benchmarkSource, /nativeCandidateSurface=/)
  assert.match(benchmarkSource, /nativeProtectedSurface=/)
  assert.match(benchmarkSource, /targetSurface=/)
  assert.match(benchmarkSource, /nativeBlockedSurface=/)
  assert.match(benchmarkSource, /sourceCandidateSurface=/)
  assert.match(benchmarkSource, /surfacePolicy:/)
  assert.match(benchmarkSource, /typingBeginMainFrameP95Ms/)
  assert.match(benchmarkSource, /typingPaintP95Ms/)
  assert.match(benchmarkSource, /typingAdAnalyticsTotalMs/)
  assert.match(benchmarkSource, /beginMainFrameP95=/)
  assert.match(benchmarkSource, /RADIUS_MULTITAB_BENCHMARK_COMPARISON/)
  assert.match(benchmarkSource, /surface-match:/)
  assert.match(benchmarkSource, /recent-owner:/)
  assert.match(benchmarkSource, /ownerAgeMs=/)
  assert.match(benchmarkSource, /action=/)
  assert.match(benchmarkSource, /reason=/)
  assert.match(benchmarkSource, /candidate=/)
  assert.match(benchmarkSource, /nativeAction=/)
  assert.match(benchmarkSource, /nativeReason=/)
  assert.match(benchmarkSource, /nativeCandidate=/)
  assert.match(benchmarkSource, /nativeProtected=/)
  assert.match(benchmarkSource, /nativeQuiet=/)
  assert.match(benchmarkSource, /target=/)
  assert.match(benchmarkSource, /targetAction=/)
  assert.match(benchmarkSource, /nativeBlocked=/)
  assert.match(benchmarkSource, /visibleUnfocused/)
  assert.match(benchmarkSource, /backgroundPageVisibleUnfocused/)
  assert.match(benchmarkSource, /focused=/)
  assert.match(benchmarkSource, /visibleUnfocusedPriorityCounts/)
  assert.match(benchmarkSource, /vuPriority=/)
  assert.match(benchmarkSource, /nativeVuPriority/)
  assert.match(benchmarkSource, /nativeVuBudget/)
  assert.match(benchmarkSource, /visibleUnfocusedPriorityBudgetStateCounts/)
  assert.match(benchmarkSource, /processPriority/)
  assert.match(benchmarkSource, /mediaAudible=/)
  assert.match(benchmarkSource, /collectVisiblePageDiagnostics/)
  assert.match(benchmarkSource, /pageTimeoutMs/)
  assert.match(benchmarkSource, /collect\.visiblePagesBeforeTyping/)
  assert.match(benchmarkSource, /visible-page-/)
  assert.match(benchmarkSource, /collect\.lifecycleBeforeTyping/)
  assert.match(benchmarkSource, /collect\.lifecycleAfterSplitFocus/)
  assert.match(benchmarkSource, /afterSplitFocus/)
  assert.match(benchmarkSource, /phaseName\.startsWith\('collect\.lifecycleBeforeTyping'\)/)
  assert.match(benchmarkSource, /beforeTyping/)
  assert.match(benchmarkBridgeSource, /getBrowserSurfaceDiagnostics/)
  assert.match(benchmarkBridgeSource, /collectPageDiagnostics/)
  assert.match(globalsSource, /BrowserShellBenchmarkSurfaceDiagnostics/)
  assert.match(globalsSource, /BrowserShellBenchmarkRenderProcessDiagnostics/)
  assert.match(globalsSource, /BrowserShellBenchmarkSurfaceMediaDiagnostics/)
  assert.match(globalsSource, /BrowserShellBenchmarkVisibleUnfocusedLifecycleDiagnostics/)
  assert.match(globalsSource, /visibleUnfocusedLifecycle/)
  assert.match(globalsSource, /quietDelayRemainingMs/)
  assert.match(benchmarkSource, /visibleUnfocusedLifecycleActionCounts/)
  assert.match(benchmarkSource, /visibleUnfocusedLifecycleReasonCounts/)
  assert.match(benchmarkSource, /vuLifecycleAction=/)
  assert.match(benchmarkSource, /vuCandidateNative=/)
  assert.match(benchmarkSource, /vuProtectedNative=/)
  assert.match(globalsSource, /visibleUnfocusedPriorityBudgetState/)
  assert.match(globalsSource, /visibleUnfocusedPriorityBudgetEnabled/)
  assert.match(globalsSource, /BrowserShellBenchmarkPageDiagnosticsResult/)
  assert.match(globalsSource, /BrowserShellBenchmarkSurfaceOwnerDiagnostics/)
  assert.match(benchmarkSource, /traceLongestEventSource/)
  assert.match(benchmarkSource, /longestBreakdown/)
  assert.match(benchmarkSource, /typingTraceLong50/)
  assert.match(benchmarkSource, /typingTraceAdMs/)
  assert.match(benchmarkSource, /collectProcessPressure/)
  assert.match(benchmarkSource, /processPressure/)
  assert.match(benchmarkSource, /rendererCpu/)
  assert.match(benchmarkSource, /--workload <deterministic\|real-web>/)
  assert.match(benchmarkSource, /startDeterministicFixtureServer/)
  assert.match(benchmarkSource, /permissionPolicy: args\.permissionPolicy/)
  assert.match(benchmarkSource, /window\.__browserShellBenchmarkDebugLogEnabled = false/)
  assert.match(benchmarkSource, /summarizePermissionDiagnostics/)
  assert.match(benchmarkSource, /openPermissionDiagnostics/)
  assert.match(benchmarkSource, /permissionDiagnostics\.totalRequested/)
  assert.match(benchmarkSource, /classifyRendererProcesses/)
  assert.match(benchmarkBridgeSource, /lifecycleSnapshot/)
  assert.match(benchmarkBridgeSource, /setBackgroundTabsFrozen/)
  assert.match(benchmarkSource, /collectNativeLifecycleSnapshot/)
  assert.match(benchmarkSource, /--freeze-background-tabs/)
  assert.match(benchmarkSource, /nativeLifecycle/)
  assert.match(benchmarkSource, /nativeFreeze/)
  assert.match(benchmarkSource, /backgroundPageVisible/)
  assert.match(benchmarkSource, /native-lifecycle-/)
  assert.match(benchmarkSource, /diagnostics = await runInPageSwitchLoop\(hostClient, sequence, args\)/)
})

test('Radius multitab benchmark enforces explicit performance budgets', () => {
  const budgetScript = packageJson.scripts['benchmark:radius-multitab:budgets'] ?? ''
  const stressScript = packageJson.scripts['benchmark:radius-multitab:stress'] ?? ''
  assert.match(budgetScript, /--workload deterministic/)
  assert.match(budgetScript, /--permission-policy block/)
  assert.match(budgetScript, /--max-switch-p95-ms 80/)
  assert.match(budgetScript, /--max-switch-long50 20/)
  assert.match(budgetScript, /--max-native-activation-p95-ms 10/)
  assert.match(budgetScript, /--max-stale-accepted-snapshot-events 0/)
  assert.match(budgetScript, /--max-radius-window-change-events 0/)
  assert.match(budgetScript, /--max-typing-frame-p95-ms 35/)
  assert.match(budgetScript, /--max-typing-long50 0/)
  assert.match(budgetScript, /--max-host-typing-frame-p95-ms 35/)
  assert.match(budgetScript, /--max-native-fresh-p95-ms 140/)
  assert.match(budgetScript, /--max-native-fresh-count 12/)
  assert.match(budgetScript, /--max-primary-renderer-count 14/)
  assert.match(budgetScript, /--max-non-tab-renderer-count 3/)
  assert.match(budgetScript, /--max-permission-prompts 0/)
  assert.match(budgetScript, /--max-background-page-visible-unfocused 0/)
  assert.match(budgetScript, /--max-visible-unfocused-renderers 0/)
  assert.match(budgetScript, /--max-ssl-handshakes 0/)
  assert.match(budgetScript, /--max-load-unsettled 0/)
  assert.match(stressScript, /--workload real-web/)
  assert.match(stressScript, /--permission-policy default/)

  assert.match(benchmarkSource, /function evaluateRunBudgets\(run, budgets\)/)
  assert.match(benchmarkSource, /run\.budgetFailures = evaluateRunBudgets\(run, args\.budgets\)/)
  assert.match(benchmarkSource, /budget-fail: metric=/)
  assert.match(benchmarkSource, /RADIUS_MULTITAB_BENCHMARK_BUDGET_FAILURES/)
  assert.match(benchmarkSource, /process\.exitCode = 1/)
  assert.match(benchmarkSource, /hostSwitch\?\.frameSummary\?\.p95Ms/)
  assert.match(benchmarkSource, /hostSwitch\?\.frameSummary\?\.long50/)
  assert.match(benchmarkSource, /switchTab\.nativeActivation/)
  assert.match(benchmarkSource, /nativeWindowSnapshot\.staleAcceptedSkipped/)
  assert.match(benchmarkSource, /nativeWindowChanged\.event\.source\.radius/)
  assert.match(benchmarkSource, /typing\?\.frameSummary\?\.p95Ms/)
  assert.match(benchmarkSource, /typing\?\.frameSummary\?\.long50/)
  assert.match(benchmarkSource, /hostTyping\?\.frameSummary\?\.p95Ms/)
  assert.match(benchmarkSource, /nativePreview\?\.elapsedP95Ms/)
  assert.match(benchmarkSource, /nativePreview\?\.freshFrameCount/)
  assert.match(benchmarkSource, /processPressure\?\.afterTyping/)
  assert.match(benchmarkSource, /processAfterTyping\?\.renderer\?\.count/)
  assert.match(benchmarkSource, /rendererClassification\?\.primaryMainFrame/)
  assert.match(benchmarkSource, /rendererClassification\?\.nonTab/)
  assert.match(benchmarkSource, /permissionDiagnostics\?\.totalRequested/)
  assert.match(benchmarkSource, /nativeLifecycle\?\.afterTyping/)
  assert.match(benchmarkSource, /lifecycleAfterTyping\?\.backgroundPageVisibleUnfocused/)
  assert.match(benchmarkSource, /lifecycleAfterTyping\?\.visibleUnfocusedRendererProcesses/)
  assert.match(benchmarkSource, /stderrCounts\?\.sslHandshake/)
  assert.match(benchmarkSource, /openResult\?\.loadResults\?\.filter\(\(load\) => load\.status === 'settled'\)/)
})

test('collapsing an active tab group commits group collapse and layout through one native transaction', () => {
  const match = contentviewRuntimeSource.match(
    /const toggleTabGroupCollapsed = React\.useCallback\(\(groupId: string\) => \{[\s\S]*?\n {2}const setTabGroupPinned/,
  )
  assert.ok(match)
  const collapseSource = match[0]

  assert.match(collapseSource, /tabToActivateAfterTabGroupCollapse/)
  assert.match(collapseSource, /const collapsingTabIds = effectiveGroup && !effectiveGroup\.collapsed \? effectiveGroup\.tabIds : \[\]/)
  assert.match(collapseSource, /detachTabsPreservingSplitSlots\(tabSlots, collapsingTabIds, orderedTabIds, targetActiveTabId\)/)
  assert.match(collapseSource, /const nextLayout = targetActiveTabId !== null/)
  assert.match(collapseSource, /label: 'runtime\.toggle-tab-group-collapsed'/)
  assert.match(collapseSource, /type: 'updateTabGroup'/)
  assert.match(collapseSource, /type: 'setLayout'/)
  assert.match(collapseSource, /result\.snapshot\.layout/)
  assert.match(collapseSource, /reason: 'collapse-tab-group-layout-prune'/)
  assert.match(collapseSource, /syncNativeHighlight: true/)
  assert.ok(
    collapseSource.indexOf("type: 'updateTabGroup'") <
      collapseSource.indexOf("type: 'setLayout'"),
  )
})

test('tab strip switch renders preserve unchanged slot entries', () => {
  assert.match(horizontalTabSlotEntriesSource, /previousEntries/)
  assert.match(horizontalTabSlotEntriesSource, /maybeReuseHorizontalTabSlotEntry/)
  assert.match(horizontalLayoutStateSource, /buildHorizontalTabSlotEntries\(tabs, tabSlots, previous\?\.entries\)/)
  assert.match(tabsBarSource, /function useTabsBarRenderCauseDiagnostics/)
  assert.match(tabsBarSource, /tabsBar\.render\.cause\.\$\{key\}/)
  assert.match(tabsBarSource, /tabsBar\.render\.cause\.noTrackedInput/)
  assert.match(tabsBarSource, /export const TabsBar = memo\(function TabsBar/)
  assert.match(tabsBarSource, /useTabFinderTargetStateGetter\(\)/)
  assert.doesNotMatch(tabsBarSource, /useTabFinderTargetState\(\)/)
  assert.match(tabFinderTargetStateSource, /useTabFinderTargetStateGetter/)
  assert.match(chatHostSource, /getFinderTargetState: \(\) =>/)
  assert.match(tabsContextSource, /type TabsBarContextActionProps = Omit/)
  assert.match(tabsContextSource, /tabsBarActionRef/)
  assert.match(tabsContextSource, /useMemo<TabsBarContextActionProps>/)
  assert.match(tabsContextSource, /currentActions\(\)\.removeTab/)
  assert.match(tabsContextSource, /function tabSlotViewsHaveSameTabsBarStructure/)
  assert.match(tabsContextSource, /function tabSlotNodesHaveSameTabsBarStructure/)
  assert.doesNotMatch(tabsContextSource, /slot\.root === other\.root/)
  assert.match(tabsContextSource, /function useStableTabsBarTabSlots/)
  assert.match(tabsContextSource, /const stableTabSlots = useStableTabsBarTabSlots\(runtime\.tabSlots\)/)
  assert.match(tabsContextSource, /function tabsHaveSameTabsBarPresentation/)
  assert.match(tabsContextSource, /function useStableTabsBarTabs/)
  assert.match(tabsContextSource, /const tabsBarTabs = useStableTabsBarTabs\(runtime\.browser\.tabs\)/)
  assert.match(tabsContextSource, /tabs: tabsBarTabs/)
  assert.match(tabsContextSource, /tabSlots: stableTabSlots/)
  assert.match(
    tabsContextSource,
    /const tabsFrameContextValue = useMemo<TabsFrameContextProps>\(\(\) => \(\{[\s\S]*?tabSlots: tabsFrameTabSlots/,
  )
  assert.match(tabsContextSource, /\.\.\.tabsBarActions/)
  assert.match(tabsBarSource, /allTabSlotEntriesRef/)
  assert.match(tabsBarSource, /tabSlotEntriesRef/)
  assert.match(tabsBarSource, /type HorizontalTabItemElementCacheEntry/)
  assert.match(tabsBarSource, /horizontalTabItemElementCacheRef/)
  assert.match(tabsBarSource, /const liveTabIds = new Set<number>\(\)/)
  assert.match(tabsBarSource, /horizontalTabItemElementCacheRef\.current\.delete\(tabId\)/)
  assert.match(tabsBarSource, /tabsBar\.tabItemElementCache\.hit/)
  assert.match(tabsBarSource, /tabsBar\.tabItemElementCache\.miss/)
  assert.match(tabsBarSource, /function firstHorizontalTabItemCacheMissReason/)
  assert.match(tabsBarSource, /tabsBar\.tabItemElementCache\.miss\.\$\{missReason\}/)
  assert.match(tabsBarSource, /tabsBar\.horizontalTabItem\.render/)
  assert.match(tabsBarSource, /cached\.activeLeafId === activeLeafId/)
  assert.match(tabsBarSource, /cached\.splitChildSignature === splitChildSignature/)
  assert.doesNotMatch(tabsBarSource, /cached\.tabById === tabById/)
  assert.match(tabsBarSource, /const contextMenuStateRef = useRef/)
  assert.match(tabsBarSource, /contextMenuStateRef\.current =/)
  assert.match(tabsBarSource, /const handleShowTabContextMenu = useCallback\(async/)
  assert.match(tabsBarSource, /const state = contextMenuStateRef\.current/)
  assert.match(tabsBarSource, /return cached\.node/)
  assert.match(tabsBarSource, /splitChildTabSignature/)
  assert.match(horizontalDragGeometrySource, /const horizontalTabItemsRef = useRef\(horizontalTabItems\)/)
  assert.match(horizontalDragGeometrySource, /horizontalTabItemsRef\.current = horizontalTabItems/)
  assert.match(horizontalDragGeometrySource, /for \(const item of horizontalTabItemsRef\.current\)/)
  assert.doesNotMatch(horizontalDragGeometrySource, /refreshPreparedHorizontalGeometry = useCallback\(\(\)[\s\S]*?\}, \[horizontalTabItems\]\)/)
  assert.match(tabsContextSource, /getWebContentsById: runtime\.getWebContentsById/)
  assert.match(tabsSidebarSource, /useTabsBar\(\)/)
  assert.doesNotMatch(tabsSidebarSource, /useTabs\(\)/)
  assert.match(tabsSidebarSource, /const MemoizedTabsSidebar = memo\(TabsSidebarComponent\)/)
  assert.match(tabsSidebarSource, /<MemoizedTabsSidebar onEnterFocusMode=\{onEnterFocusMode\}/)
  assert.match(tabsContextSource, /createWorktreeFromProjectSection: \(\.\.\.args\) => currentActions\(\)\.createWorktreeFromProjectSection/)
  assert.match(tabsContextSource, /const tabsBarState = useMemo[\s\S]*projectsById,[\s\S]*tabSwitcherHighlightedTabId/)
  assert.match(tabsContextSource, /\.\.\.tabsBarState,[\s\S]*\.\.\.tabsBarActions/)
  assert.doesNotMatch(tabsContextSource, /deferredTabsBarState/)
  assert.match(tabHoverCardActionsSource, /useTabsBar\(\)/)
  assert.match(tabHoverCardActionsSource, /useChatHostActions\(\)/)
  assert.match(tabHoverCardActionsSource, /latestActionsRef/)
  assert.match(tabHoverCardActionsSource, /latestActionsRef\.current\.getWebContentsById/)
  assert.doesNotMatch(tabHoverCardActionsSource, /useTabs\(\)/)
})

test('instant tab preview hides from native retained-frame events without React hide commits', () => {
  assert.match(
    contentViewportSource,
    /useLayoutEffect\(\(\) => \{\s*if \(!element \|\| webContents\.isDestroyed\) return/,
    'tab WebContents replacement must begin before paint',
  )
  assert.match(contentViewHostServiceSource, /bind:cleanup-retain-for-rebind/)
  assert.match(contentViewHostServiceSource, /element-teardown/)
  assert.match(contentViewportSource, /rendererContentViewHostService\.bind/)
  assert.doesNotMatch(contentViewportSource, /\.bindWebContents\(/)
  assert.doesNotMatch(contentViewportSource, /\.unbindWebContents\(/)
  assert.match(contentViewportSource, /previousWebContentsId/)
  assert.match(benchmarkSource, /atomicReplacementCount/)
  assert.match(benchmarkSource, /explicitUnbindCount/)
  assert.match(benchmarkSource, /atomicRebind=/)
  assert.match(benchmarkSource, /switchUnbind=/)
  assert.match(contentViewportSource, /onNativeRetainedPreviewHidden/)
  assert.match(contentViewportSource, /contentViewport\.nativeRetainedPreview\.hidden/)
  assert.match(contentViewportSource, /freshFrameSource/)
  assert.match(contentViewportSource, /bindToFreshFrameMs/)
  assert.match(contentViewportSource, /bindToFreshFrameActivationMs/)
  assert.match(contentViewportSource, /freshFrameObserverLagMs/)
  assert.match(contentViewportSource, /holderBoundToFreshFrameMs/)
  assert.match(contentViewportSource, /localSurfaceIdChangeCountSinceBound/)
  assert.match(contentViewportSource, /nativeVisualPropertiesSyncMs/)
  assert.match(contentViewportSource, /nativeViewportRectSyncCountSinceLastBind/)
  assert.match(contentViewportSource, /nativeDuplicateViewportRectSyncCountSinceLastBind/)
  assert.match(contentViewportSource, /nativeViewportRectAgeMs/)
  assert.match(contentViewportSource, /holderRecentTabWarm/)
  assert.match(contentViewportSource, /holderRecentTabWarmStartCount/)
  assert.match(contentViewportSource, /holderRecentTabWarmEvictedCount/)
  assert.match(contentViewportSource, /holderRecentTabWarmPolicyLimit/)
  assert.match(contentViewHostServiceSource, /contentViewport\.bindWebContents\.diagnosticAck/)
  assert.doesNotMatch(contentViewHostServiceSource, /contentViewport\.bindWebContents\.roundTrip/)
  assert.match(benchmarkSource, /warmEvictedMax/)
  assert.match(benchmarkSource, /warmPolicyLimitMax/)
  assert.match(benchmarkSource, /nativeDiagAckP95/)
  assert.match(browserCellContentSource, /handleNativeRetainedPreviewHidden/)
  assert.match(browserCellContentSource, /previewImageRef/)
  assert.match(browserCellContentSource, /fallback-after-bind/)
  assert.match(browserCellContentSource, /previewHiddenRef\.current = false/)
  assert.doesNotMatch(browserCellContentSource, /<ContentViewportPane\s+key=\{webContents\.id\}/)
  assert.doesNotMatch(browserCellContentSource, /<ContentViewport\s+key=\{webContents\.id\}/)
  assert.doesNotMatch(browserCellContentSource, /setPreviewSrc\(null\)/)
})

test('retained preview PNG cache work stays off the switch-time UI thread', () => {
  assert.match(webContentsHolderSource, /BitmapToPngBytes/)
  assert.match(webContentsHolderSource, /base::ThreadPool::PostTaskAndReplyWithResult/)
  assert.match(webContentsHolderSource, /base::TaskPriority::BEST_EFFORT/)
  assert.match(webContentsHolderSource, /last_frame_preview_capture_sequence_/)
})

test('native viewport geometry diagnostics catch duplicate and stale rect sync', () => {
  assert.doesNotMatch(
    electronContentViewElementSource,
    /const bindResult = viewport\.bind\(wc\.id\);\s*if \(typeof syncRect === 'function'\) {\s*syncRect\(\);/s,
  )
  assert.match(
    electronContentViewElementSource,
    /if \(\(this as any\)\.__viewportHasSyncedRect !== true\) {\s*const syncRect = \(this as any\)\.__viewportSyncRect;\s*if \(typeof syncRect === 'function'\) {[\s\S]*?syncRect\(\);/s,
  )
  assert.match(electronContentViewElementSource, /__viewportHasSyncedRect/)
  assert.match(electronContentViewElementSource, /__viewportLastElementRect/)
  assert.match(electronContentViewElementSource, /__viewportLastCornerRadii/)
  assert.match(electronContentViewElementSource, /__viewportLastElementVisible/)
  assert.match(electronContentViewElementSource, /__viewportRequestedVisible/)
  assert.match(electronContentViewElementSource, /if \(\(this as any\)\.__viewportHasSyncedRect !== true\)/)
  assert.match(electronContentViewElementSource, /viewport\.setVisible\(elementVisible\)/)
  assert.match(electronContentViewElementSource, /__viewportLastElementVisible !== false/)
  assert.match(viewportSource, /duplicate_viewport_rect_sync_count_/)
  assert.match(viewportSource, /viewport_visibility_sync_count_/)
  assert.match(viewportSource, /duplicate_viewport_visibility_sync_count_/)
  assert.match(viewportSource, /viewport_rect_sync_count_since_last_bind/)
  assert.match(viewportSource, /viewport_visibility_sync_count_since_last_bind/)
  assert.match(viewportSource, /last_element_viewport_rect_sync_at_/)
  assert.match(viewportSource, /last_element_viewport_rect_change_at_/)
  assert.match(viewportSource, /bounds == \*last_element_viewport_rect_/)
  assert.match(viewportSource, /fresh_frame_observer_lag_ms_/)
  assert.match(viewportSource, /holder_bound_to_fresh_frame_ms_/)
  assert.match(viewportSource, /StartRecentTabWarmHold/)
  assert.match(viewportSource, /holder_recent_tab_warm/)
  assert.match(viewportSource, /holder_was_already_content_visible/)
  assert.match(viewportSource, /ShowHolderForViewport\(wc, holder_was_already_content_visible\)/)
  assert.match(viewportSource, /if \(element_visible_ == visible\) {\s*\n\s*\+\+duplicate_viewport_visibility_sync_count_;\s*\n\s*return;\s*\n\s*}/)
  assert.match(viewportSource, /holder_recent_tab_warm_start_count/)
  assert.match(viewportSource, /holder_recent_tab_warm_evicted_count/)
  assert.match(contentViewportSource, /holderWasAlreadyContentVisible/)
  assert.match(contentViewportSource, /nativeViewportVisibilitySyncCountSinceLastBind/)
  assert.match(contentViewportSource, /nativeDuplicateViewportVisibilitySyncCountSinceLastBind/)
  assert.match(benchmarkSource, /warmContentVisible/)
  assert.match(benchmarkSource, /visibleSync=/)
  assert.match(benchmarkSource, /dupVisibleSync=/)
  assert.match(webContentsHolderSource, /kMaxRecentTabWarmHolders = 16/)
  assert.match(webContentsHolderSource, /EndRecentTabWarmHold/)
  assert.match(webContentsHolderSource, /RecentTabWarmHoldEndReason::kPolicyEvict/)
  assert.match(webContentsHolderSource, /kRecentTabWarmHoldDuration =\s*(?:\n\s*)?base::Seconds\(10\)/)
  assert.match(webContentsHolderSource, /kBackgroundTabFreezeDelay =\s*(?:\n\s*)?base::Seconds\(1\)/)
  assert.match(webContentsHolderSource, /kBackgroundTabSwitchQuietDelay =\s*\n\s*base::Milliseconds\(750\)/)
  assert.match(webContentsHolderSource, /kBackgroundTabFreezeJitterStep =\s*\n\s*base::Milliseconds\(150\)/)
  assert.match(webContentsHolderSource, /kBackgroundTabFreezeJitterBuckets = 8/)
  assert.match(webContentsHolderSource, /ScheduleBackgroundFreeze/)
  assert.match(webContentsHolderSource, /CancelBackgroundFreeze/)
  assert.match(webContentsHolderSource, /MaybeFreezeForBackgroundPolicy/)
  assert.match(webContentsHolderSource, /CanScheduleBackgroundFreeze/)
  assert.match(webContentsHolderSource, /CanFreezeForBackgroundPolicy/)
  assert.match(webContentsHolderSource, /LastContentViewBindTime\(\) = base::TimeTicks::Now\(\)/)
  assert.match(webContentsHolderSource, /wc_id_ % kBackgroundTabFreezeJitterBuckets/)
  assert.match(webContentsHolderSource, /base::TimeTicks::Now\(\) - last_bind_time <\s*\n\s*kBackgroundTabSwitchQuietDelay/)
  assert.match(webContentsHolderSource, /web_contents_->IsLoading\(\) && !recent_tab_warm_/)
  assert.match(webContentsHolderSource, /!auto_discardable_ \|\| pinned_ \|\| needs_attention_/)
  assert.match(webContentsHolderSource, /IsCurrentlyAudible\(\) \|\| IsDevToolsOpened\(\) \|\| DebuggerIsAttached\(\)/)
  assert.match(webContentsHolderSource, /HasActiveMediaCapture/)
  assert.match(webContentsHolderSource, /BuildVisibleUnfocusedLifecycleDiagnostics/)
  assert.match(webContentsHolderSource, /candidate-visible-unfocused-tab/)
  assert.match(webContentsHolderSource, /candidate-after-switch-quiet/)
  assert.match(webContentsHolderSource, /if \(frozen_ && viewport && viewport->element_visible\(\)\)\s*\n\s*SetFrozen\(false\)/)
  assert.match(webContentsHolderSource, /if \(visible\) {\s*\n\s*CancelBackgroundFreeze\(\);\s*\n\s*if \(frozen_\)\s*\n\s*SetFrozen\(false\)/)
})

test('browser frame top bar keeps stable inputs during switch follow-up renders', () => {
  assert.match(tabsContextSource, /type TabsFrameActionContextProps = Pick/)
  assert.match(tabsContextSource, /const TabsFrameActionContext = createContext/)
  assert.match(tabsContextSource, /const TabsFrameContext = createContext/)
  assert.match(tabsContextSource, /tabsFrameActionRef/)
  assert.match(tabsContextSource, /useMemo<TabsFrameActionContextProps>/)
  assert.match(tabsContextSource, /currentActions\(\)\.openChatPanelForActiveTab/)
  assert.match(tabsContextSource, /export function useTabsFrame\(\)/)
  assert.match(tabsContextSource, /export function useTabsFrameActions\(\)/)
  assert.match(browserShellFrameSessionSource, /useTabsFrame\(\)/)
  assert.doesNotMatch(browserShellFrameSessionSource, /useTabs\(\)/)
  assert.match(chatHostSource, /interface ChatHostPanelStateSnapshot/)
  assert.match(chatHostSource, /const ChatHostPanelStateContext = React\.createContext/)
  assert.match(chatHostSource, /const panelStateSnapshot = React\.useMemo<ChatHostPanelStateSnapshot>/)
  assert.match(chatHostSource, /export function useChatHostPanelState\(\)/)
  assert.match(chatPanelContextSource, /useChatHostPanelState/)
  assert.match(chatPanelContextSource, /export function useChatPanelSurfaceState\(\)/)
  assert.match(appSource, /useChatPanelSurfaceState\(\)/)
  assert.match(browserShellFrameSessionSource, /useChatPanelSurfaceState\(\)/)
  assert.doesNotMatch(browserShellFrameSessionSource, /useChatPanel\(\)/)
  assert.match(appSource, /const handleToggleSidebar = useCallback\(\(source: 'button' \| 'shortcut' = 'button'\) =>/)
  assert.match(appSource, /onToggleSidebar=\{handleToggleSidebar\}/)
  assert.doesNotMatch(appSource, /useNativeBrowserShell/)
  assert.match(browserFrameSource, /const BrowserFrame = React\.memo\(function BrowserFrame/)
  assert.match(browserShellFrameShellSource, /export const BrowserShellFrameShell = React\.memo\(function BrowserShellFrameShell/)
  assert.match(browserSplitLayoutSource, /export const BrowserSplitLayout = React\.memo\(function BrowserSplitLayout/)
  assert.match(browserSplitBranchSource, /export const BrowserSplitBranch = React\.memo\(function BrowserSplitBranch/)
  assert.match(browserSplitCellSource, /export const BrowserSplitCell = React\.memo\(function BrowserSplitCell/)
  assert.match(browserCellActionsSource, /useTabsFrameActions\(\)/)
  assert.doesNotMatch(browserCellActionsSource, /useTabs\(\)/)
  assert.match(browserCellActionsSource, /latestActionStateRef/)
  assert.match(browserCellActionsSource, /frameActions\.loadAddress/)
  assert.match(browserCellActionsSource, /latestActionStateRef\.current\.tabId/)
  assert.doesNotMatch(browserCellActionsSource, /const cellOpts = React\.useMemo/)
  assert.match(browserSplitCellSource, /latestLeafIdRef/)
  assert.match(browserSplitCellSource, /focusCellRef\.current\(latestLeafIdRef\.current, \{/)
  assert.match(browserSplitCellSource, /closeCellRef\.current\(latestLeafIdRef\.current\)/)
  assert.match(browserSplitCellSource, /\[bindFrameContentView, leaf\.id\]/)
  assert.match(browserCellTopBarSource, /const MemoizedBrowserTopBar = React\.memo\(BrowserTopBar\)/)
  assert.match(browserCellTopBarSource, /function useStableTopBarTabs/)
  assert.match(browserCellTopBarSource, /tabChromeMenuSignature/)
  assert.match(browserCellTopBarSource, /topBarTabsRef/)
  assert.match(browserCellTopBarSource, /const getTopBarTabs = React\.useCallback/)
  assert.match(browserCellTopBarSource, /getTabs=\{getTopBarTabs\}/)
  assert.match(browserCellTopBarSource, /function useBrowserCellTopBarRenderCauseDiagnostics/)
  assert.match(browserCellTopBarSource, /browserCellTopBar\.render\.cause\.\$\{key\}/)
  assert.match(browserCellTopBarSource, /browserCellTopBar\.render\.cause\.noTrackedInput/)
  assert.match(browserCellTopBarSource, /const pageThemeColor =/)
  assert.doesNotMatch(browserCellTopBarSource, /cell\.webContents\.observeState/)
  assert.match(browserTopBarSource, /BrowserFrameBenchmarkProfiler id="AddressBar"/)
  assert.match(browserTopBarSource, /BrowserFrameBenchmarkProfiler id="ExtensionActionToolbar"/)
  assert.match(browserTopBarSource, /BrowserFrameBenchmarkProfiler id="BookmarksBar"/)
  assert.match(browserTopBarSource, /const reloadAddressBar = React\.useCallback/)
  assert.match(addressBarSource, /function useAddressBarRenderCauseDiagnostics/)
  assert.match(addressBarSource, /getTabs\?: \(\) => readonly BrowserTab\[\]/)
  assert.match(addressBarSource, /const readTabs = useCallback/)
  assert.match(addressBarSource, /const currentTabs = readTabs\(\)/)
  assert.match(addressBarSource, /rendererOmniboxSubmissionService\.submit\(\{/)
  assert.match(omniboxSubmissionServiceSource, /this\.localScope\.resolveSubmission\(\{/)
  assert.match(omniboxLocalScopeServiceSource, /findOpenTabSuggestionTarget\(/)
  assert.match(omniboxLocalScopeServiceSource, /params\.selectedSuggestion \?\? localTabFallback/)
  assert.match(addressBarSource, /addressBar\.render\.cause\.\$\{key\}/)
  assert.match(addressBarSource, /export default React\.memo\(AddressBar\)/)
  assert.match(permissionPromptsSource, /const cvRef = React\.useRef/)
  assert.match(permissionPromptsSource, /const pendingRef = React\.useRef/)
  assert.match(permissionPromptsSource, /const pendingPrompt = pendingRef\.current/)
  assert.match(permissionPromptsSource, /const promptHost = cvRef\.current/)
  assert.match(permissionPromptsSource, /\}, \[finishPrompt\]\)/)
  assert.match(bookmarkStateSource, /return React\.useMemo\(/)
})
