import type {
  NativeAutocompletePopupEvent,
  NativeAutocompletePopupOptions,
} from '@shared/contracts/native-autocomplete'

declare module '*?worker&url' {
  const workerUrl: string
  export default workerUrl
}

declare module '*.ts?worker&url' {
  const workerUrl: string
  export default workerUrl
}

declare module '*?inline' {
  const dataUri: string
  export default dataUri
}

declare module '*.png?inline' {
  const dataUri: string
  export default dataUri
}

declare module '../../../../packages/brand/src/assets/logos/logomark.png?inline' {
  const dataUri: string
  export default dataUri
}

declare module '*.svg' {
  const assetUrl: string
  export default assetUrl
}

declare module '*.css' {}

declare module '@playwright/test' {
  export const chromium: unknown
}

import type {
  BeginTearOutPreviewLiftRequest,
  BeginTearOutPreviewRequest,
  BeginTearOutPreviewResponse,
  CancelTearOutPreviewRequest,
  CommitTearOutPreviewRequest,
  GetTearOutSplitIntentRequest,
  PendingTearOutAdoption,
  PrimeTearOutPreviewRequest,
  ReturnTearOutToDockedReplicaRequest,
  TargetTearOutAdoptedRequest,
  TearOutHapticPattern,
  TearOutSourceHoverStateEvent,
  TearOutTargetBarLayoutRequest,
  TearOutTargetCommitEvent,
  TearOutTargetHoverEnterEvent,
  TearOutTargetHoverLeaveEvent,
  TearOutTargetHoverUpdateEvent,
  UpdateTearOutPreviewRequest,
} from '@shared/tabs/tab-tearout'
import type {
  BrowserShellOpenPagePopupWindowRequest,
  BrowserShellOpenPagePopupWindowResponse,
  BrowserShellPagePopupCompletedEvent,
} from '@shared/tabs/page-popup'
import type {
  SplitContentViewClickThroughRequest,
  SplitContentViewClickThroughResponse,
} from '@shared/tabs/split-contentview-input'
import type {
  DeepPartial,
  TabTearOutDebugConfig,
  TabTearOutDebugExportFormat,
} from '@shared/tabs/tab-tearout-debug'
import type { ParsedTabTearOutProbeRun } from '@shared/tabs/tab-tearout-probe-parser'
import type {
  TabSwitcherEndRequest,
  TabSwitcherInputEvent,
  TabSwitcherSetIndexRequest,
  TabSwitcherStartRequest,
  TabSwitcherUpdateRequest,
} from '@shared/tabs/tab-switcher'
import type {
  BrowserKeybindingsSnapshot,
  BrowserShortcutConflictPolicy,
  BrowserShortcutId,
  BrowserShortcutTriggerEvent,
} from '@shared/shortcuts/contracts'
import type {
  FindInPageHideRequest,
  FindInPageNativeEvent,
  FindInPageShowRequest,
  FindInPageUpdateRequest,
} from '@shared/find-in-page/contracts'
import type {
  PermissionPopoverDecision,
  PermissionPopoverRequest,
} from '@shared/permissions/contracts'
import type {
  BrowserShellAuthDialogRequest,
  BrowserShellAuthDialogResponse,
} from '@shared/auth/contracts'
import type {
  BrowserShellJavaScriptDialogRequest,
  BrowserShellJavaScriptDialogResponse,
} from '@shared/dialogs/contracts'
import type {
  BrowserShellChooserDialogRequest,
  BrowserShellChooserDialogResponse,
} from '@shared/choosers/contracts'
import type {
  BrowserShellFileDialogRequest,
  BrowserShellFileDialogResponse,
} from '@shared/files/contracts'
import type {
  NavigationHistoryMenuShowRequest,
  NavigationHistoryMenuShowResponse,
  ExternalProtocolDialogRequest,
  ExternalProtocolDialogResponse,
  ProtocolHandlerPickerDialogRequest,
  ProtocolHandlerPickerDialogResponse,
  RepostFormDialogRequest,
  RepostFormDialogResponse,
} from '@shared/navigation/contracts'
import type {
  BrowserShellSecurityInterstitialRequest,
  BrowserShellSecurityInterstitialResponse,
} from '@shared/security/contracts'
import type {
  TranslationShowOfferRequest,
  TranslationShowOfferResponse,
} from '@shared/translation/contracts'
import type {
  BookmarkBarContextMenuShowRequest,
  BookmarkBarContextMenuShowResponse,
  BookmarkContextMenuShowRequest,
  BookmarkContextMenuShowResponse,
  BookmarkOverflowMenuShowRequest,
  BookmarkOverflowMenuShowResponse,
  BookmarkPopoverHideRequest,
  BookmarkPopoverShowRequest,
  BookmarkPopoverShowResponse,
} from '@shared/bookmarks/contracts'
import type {
  SiteMenuShowCertificateRequest,
  SiteMenuShowCertificateResponse,
  SiteMenuShowRequest,
  SiteMenuShowResponse,
} from '@shared/site-menu/contracts'
import type {
  TabSearchHoverPreviewEvent,
  TabSearchPopoverHideRequest,
  TabSearchPopoverShowRequest,
  TabSearchPopoverShowResponse,
} from '@shared/tab-search/contracts'
import type {
  SplitWithTabMenuHideRequest,
  SplitWithTabMenuShowRequest,
  SplitWithTabMenuShowResponse,
} from '@shared/split-with-tab/contracts'
import type {
  SidebarOverlayIntentEvent,
  SidebarOverlayShowRequest,
} from '@shared/sidebar-overlay/contracts'
import type {
  OmnibarOverlayHideRequest,
  OmnibarOverlayInputEvent,
  OmnibarOverlayShowRequest,
  OmnibarOverlayShowResponse,
  OmnibarOverlayUpdateRequest,
} from '@shared/omnibar-overlay/contracts'
import type { WindowDragBeginRequest } from '@shared/window/contracts'
import type {
  TabHoverCardButtonEvent,
  TabHoverCardHideRequest,
  TabHoverCardHoverEvent,
  TabHoverCardShowRequest,
  TabHoverCardUpdateRequest,
} from '@shared/tab-hover-card/contracts'
import type {
  NativeTooltipHideRequest,
  NativeTooltipShowRequest,
} from '@shared/tooltip/contracts'
import type {
  PasswordSavePromptDecision,
  PasswordSavePromptHideRequest,
  PasswordSavePromptShowRequest,
} from '@shared/password-save-prompt/contracts'
import type {
  BrowserHarnessCursorAck,
  BrowserHarnessCursorHideEvent,
  BrowserHarnessCursorMoveEvent,
  BrowserHarnessCursorNativeHideRequest,
  BrowserHarnessCursorNativeMoveRequest,
} from '@shared/browser-harness/cursor-contracts'
import type {
  AgentHarnessCreateSessionRequest,
  AgentHarnessCreateSessionResponse,
  AgentHarnessReleaseSessionRequest,
  AgentHarnessReleaseSessionResponse,
} from '@shared/browser-harness/agent-harness-contracts'
import type {
  AgentTabsCommand,
  AgentTabsResponse,
} from '@shared/tabs/agent-tabs'
import type { BrowserShellProfilesApi } from '@shared/profiles/contracts'
import type { SettingsWindowShowOptions } from '@shared/settings/contracts'
import type { OpenUrlInTabRequest } from '@shared/tabs/open-url-in-tab'
import type {
  BrowserShellListWorkspaceFilesRequest,
  BrowserShellListWorkspaceFilesResponse,
  BrowserShellReadTextFileRequest,
  BrowserShellReadTextFileResponse,
} from '@shared/files/contracts'
import type {
  DownloadActionResponse,
  DownloadTestActionLogEntry,
  DownloadsEventPayload,
  DownloadsBrowserSurface,
  DownloadsClearResponse,
  DownloadsListResponse,
  DownloadsShowNativePopoverResponse,
  DownloadsShowWarningRequest,
  DownloadsShowWarningResponse,
} from '@shared/downloads/contracts'
import type { DownloadRecord } from '@shared/downloads/types'
import type {
  BrowserShellChatAuthFallbackPayload,
  BrowserShellChatConversationTitleUpdatedPayload,
  BrowserShellChatEndPayload,
  BrowserShellChatPrewarmRequest,
  BrowserShellChatPrewarmResponse,
  BrowserShellPermissionReplyPayload,
  BrowserShellSaveTextFileRequest,
  BrowserShellSaveTextFileResponse,
  BrowserShellPickProjectDirectoryResponse,
  BrowserShellPickFilesResponse,
  BrowserShellChatConversationCancelRequest,
  BrowserShellChatTurnCancelRequest,
  BrowserShellChatTurnContinueRequest,
  BrowserShellChatTurnContinueResponse,
  BrowserShellChatTurnEventsPayload,
  BrowserShellChatTurnHydrateRequest,
  BrowserShellChatTurnHydrateResponse,
  BrowserShellChatResumeAdviceRequest,
  BrowserShellChatResumeAdviceResponse,
  BrowserShellChatBackgroundTaskStopRequest,
  BrowserShellChatBackgroundTaskStopResponse,
  BrowserShellChatResumeWarningDismissRequest,
  BrowserShellChatResumeWarningDismissResponse,
  BrowserShellChatBlobGetRequest,
  BrowserShellChatBlobGetResponse,
  BrowserShellChatTurnResumeRequest,
  BrowserShellChatTurnResumeResponse,
  BrowserShellChatTurnSubscribeRequest,
  BrowserShellChatTurnSubscribeResponse,
  BrowserShellChatTurnActiveForConversationRequest,
  BrowserShellChatTurnActiveForConversationResponse,
  BrowserShellChatTurnStartRequest,
  BrowserShellChatTurnStartResponse,
  BrowserShellChatTurnSteerRequest,
  BrowserShellChatTurnSteerResponse,
} from '@shared/chat/contracts'
import type {
  BrowserShellPersistedChatSession,
  ChatConversationOpenFromHistoryRequest,
  ChatConversationsUpsertRequest,
  ChatConversationsUpsertResponse,
  ChatHistoryLoadRequest,
  ChatHistorySaveRequest,
} from '@shared/chat/history-contracts'
import type {
  GenerateChatTitleRequest,
  GenerateChatTitleResponse,
} from '@shared/chat/title-contracts'
import type {
  BrowserShellSkillsGetResponse,
  BrowserShellSkillsLoadResponse,
} from '@shared/skills/contracts'
import type { BrowserShellAgentAuthStatuses } from '@shared/agent-auth/contracts'
import type {
  BrowserShellWorkOSAuthActionResult,
  BrowserShellWorkOSAuthPasswordRequest,
  BrowserShellWorkOSAuthPasswordResult,
  BrowserShellWorkOSAuthSession,
  BrowserShellWorkOSAuthSignInRequest,
  BrowserShellWorkOSAuthVerifyEmailRequest,
} from '@shared/workos-auth/contracts'
import type {
  ProjectGitBranchDiffEnumerateRequest,
  ProjectGitBranchDiffEnumerateResponse,
  ProjectGitBranchDiffPathSummaryRequest,
  ProjectGitBranchDiffPathSummaryResponse,
  ProjectGitBranchDiffFileRequest,
  ProjectGitBranchDiffFileResponse,
  ProjectGitBranchDiffFilesRequest,
  ProjectGitBranchDiffFilesResponse,
  ProjectGitTurnDiffEnumerateRequest,
  ProjectGitTurnDiffEnumerateResponse,
  ProjectGitTurnDiffFilesRequest,
  ProjectGitTurnDiffFilesResponse,
  ProjectGitBranchDiffRequest,
  ProjectGitBranchDiffResponse,
  ProjectGitChangedEvent,
  ProjectGitCheckoutBranchRequest,
  ProjectGitCommitAndCheckoutBranchRequest,
  ProjectGitOpenFileRequest,
  ProjectGitOpenFileResponse,
  ProjectGitStatusRequest,
  ProjectGitStatusResponse,
  ProjectGitUnwatchChangesRequest,
  ProjectGitUnwatchChangesResponse,
  ProjectGitWatchChangesRequest,
  ProjectGitWatchChangesResponse,
} from '@shared/project-git/contracts'
import type {
  BrowserShellTerminalApi,
} from '@shared/terminal/contracts'
import type {
  BrowserShellCreateWorktreeRequest,
  BrowserShellCreateWorktreeResponse,
  BrowserShellCreateWorktreeWithDialogRequest,
  BrowserShellCreateWorktreeWithDialogResponse,
  BrowserShellDeleteWorktreeRequest,
  BrowserShellDeleteWorktreeResponse,
  BrowserShellDeleteWorktreeWithConfirmationRequest,
  BrowserShellDeleteWorktreeWithConfirmationResponse,
  BrowserShellListWorktreesResponse,
  BrowserShellRenameWorktreeRequest,
  BrowserShellRenameWorktreeResponse,
} from '@shared/worktrees/contracts'
import type {
  BrowserShellRecentWorkspacesResponse,
  BrowserShellRecordRecentWorkspaceRequest,
  BrowserShellRemoveRecentWorkspaceRequest,
} from '@shared/workspaces/recent-workspaces'
import type {
  PwaConfirmInstallRequest,
  PwaConfirmInstallResponse,
  PwaConfirmOpenAppWindowRequest,
  PwaConfirmOpenAppWindowResponse,
  PwaOpenAppWindowRequest,
  PwaOpenAppWindowResponse,
  PwaWindowContext,
} from '@shared/pwa/contracts'
import type {
  DevToolsWindowRequest,
  DevToolsWindowResponse,
} from '@shared/devtools/contracts'
import type {
  BrowserShellExtensionExecuteActionRequest,
  BrowserShellExtensionExecuteCommandRequest,
  BrowserShellExtensionLoadRequest,
  BrowserShellExtensionRemoveRequest,
  BrowserShellExtensionSetIncognitoAccessRequest,
  BrowserShellExtensionTabScopedRequest,
} from '@shared/browser-extensions/contracts'
import type {
  BrowserShellExtensionActionsChangedEvent,
  BrowserShellExtensionActionContextMenuShowRequest,
  BrowserShellExtensionActionContextMenuShowResponse,
  BrowserShellExtensionActionExecuteRequest,
  BrowserShellExtensionActionExecuteResponse,
  BrowserShellExtensionActionHidePopupRequest,
  BrowserShellExtensionActionInspectPopupRequest,
  BrowserShellExtensionActionInspectPopupResponse,
  BrowserShellExtensionActionListRequest,
  BrowserShellExtensionActionListResponse,
  BrowserShellExtensionActionMenuShowRequest,
  BrowserShellExtensionActionMenuShowResponse,
  BrowserShellExtensionActionPopupClosedEvent,
  BrowserShellExtensionActionSetPinnedRequest,
  BrowserShellExtensionActionSetPinnedResponse,
  BrowserShellExtensionActionShowPopupRequest,
  BrowserShellExtensionActionShowPopupResponse,
} from '@shared/browser-extensions/action-contracts'
import type {
  BrowserShellExtensionBrowserDisplayNameResponse,
  BrowserShellExtensionInstallConfirmRequest,
  BrowserShellExtensionInstallConfirmResponse,
} from '@shared/browser-extensions/install-contracts'
import type {
  BrowserShellClosePrivateWindowsResponse,
  BrowserShellOpenPrivateWindowRequest,
  BrowserShellOpenPrivateWindowResponse,
} from '@shared/private-browsing/contracts'
import type {
  BrowserShellContentBlockingSetSiteEnabledRequest,
  BrowserShellContentBlockingSiteRequest,
  BrowserShellContentBlockingSiteState,
} from '@shared/content-blocking/contracts'
import type {
  NativeBrowserCredentialChooseRequest,
  NativeBrowserCredentialChooseResponse,
  NativeBrowserCredentialFillRequest,
  NativeBrowserCredentialFillResponse,
  NativeBrowserCredentialSuggestionsRequest,
  NativeBrowserCredentialSuggestionsResponse,
  NativeBrowserGroupTabsRequest,
  NativeBrowserMoveGroupRequest,
  NativeBrowserOpenSavedGroupRequest,
  NativeBrowserSavedGroupRequest,
  NativeBrowserSessionWindowRequest,
  NativeBrowserSetSessionWindowRequest,
  NativeBrowserTabBooleanMutation,
  NativeBrowserTabMoveRequest,
  NativeBrowserTabMutation,
  NativeBrowserTabNavigateRequest,
  NativeBrowserTabReloadRequest,
  NativeBrowserTabsSnapshot,
  NativeBrowserUngroupTabsRequest,
  NativeBrowserUpdateGroupRequest,
} from '@shared/native-browser/contracts'
import type {
  BrowserShellPrintTabRequest,
  BrowserShellPrintTabResponse,
  BrowserShellPrintTabToPdfRequest,
  BrowserShellPrintTabToPdfResponse,
  PrintPreviewCloseSurfaceRequest,
  PrintPreviewShowSurfaceRequest,
  PrintPreviewShowSurfaceResponse,
} from '@shared/print/contracts'
import type {
  TabContextMenuShowRequest,
  TabContextMenuShowResponse,
} from '@shared/tabs/tab-context-menu'
import type { BrowserShellTabSessionSnapshot } from '@shared/tabs/tab-session'
import type {
  BrowserShellRecentlyClosedEntryRemoveRequest,
  BrowserShellRecentlyClosedEntryRestoreEvent,
  BrowserShellRecentlyClosedTabEntry,
  BrowserShellRecentlyClosedTabGroupEntry,
  BrowserShellRecentlyClosedTabGroupRecordRequest,
  BrowserShellRecentlyClosedTabRecordRequest,
  BrowserShellRecentlyClosedTabsListRequest,
  BrowserShellRecentlyClosedTabsSnapshot,
  BrowserShellRecentlyClosedWindowRestoreRequest,
  BrowserShellRecentlyClosedWindowRestoreResponse,
} from '@shared/tabs/recently-closed'
import type {
  BrowserShellSavedTabGroup,
  BrowserShellSavedTabGroupOpenRequest,
  BrowserShellSavedTabGroupOpenResponse,
  BrowserShellSavedTabGroupRemoveRequest,
  BrowserShellSavedTabGroupRemoveResponse,
  BrowserShellSavedTabGroupSaveRequest,
  BrowserShellSavedTabGroupsListRequest,
} from '@shared/tabs/saved-tab-groups'
import type {
  BrowserShellUpdateActionResult,
  BrowserShellUpdateState,
} from '@shared/updates/contracts'
import type { DesktopUpdateChannel } from '@sandbox-technologies/release-kit/desktop'
import type * as React from 'react'

export {}

type ContentViewInputMode = 'browse' | 'edit' | 'none'

type ContentViewIntrinsicProps = Omit<
  React.DetailedHTMLProps<React.HTMLAttributes<ContentViewElement>, ContentViewElement>,
  'inputMode'
> & {
  webContents?: ElectronWebContents
  src?: string
  partition?: string
  preload?: string
  useragent?: string
  inputMode?: ContentViewInputMode
  'webcontents-only'?: string | boolean
  'auto-close-window-on-empty'?: string | boolean
  allowchromewebui?: string | boolean
  allowchromehistory?: string | boolean
  allowchromesettings?: string | boolean
  browserLogo?: string
  browserName?: string
}

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      contentview: ContentViewIntrinsicProps
    }
  }
}

declare global {
  namespace JSX {
    interface IntrinsicElements {
      contentview: ContentViewIntrinsicProps
    }
  }
}

declare global {
  const __SOL_BROWSER_VERSION__: string
  const __SOL_BROWSER_RELEASE_LANE__: string
  const __SOL_BROWSER_RELEASE_CHANNEL__: string
  const __SOL_BROWSER_UPDATE_CHECKS_ENABLED__: boolean
  const __SOL_BROWSER_SENTRY_DSN__: string
  const __SOL_BROWSER_SENTRY_ENABLE_DEV__: boolean

  interface ImportMetaEnv {
    readonly DEV?: boolean
    readonly VITE_INSPECTOR_CHAT_DEBUG?: string
    readonly VITE_INSPECTOR_CHAT_SEND_DEBUG?: string
    readonly VITE_INSPECTOR_CHAT_REVIEW_DIFF_DEBUG?: string
    readonly VITE_INSPECTOR_HARNESS_DEBUG?: string
    readonly VITE_INSPECTOR_PROJECT_GIT_DIFF_DEBUG?: string
    readonly VITE_INSPECTOR_PROJECT_GIT_TRACE?: string
    readonly VITE_INSPECTOR_PROJECT_GIT_AUTO_RELOAD?: string
    readonly VITE_SIDEBAR_DRAG_DEBUG?: string
    readonly VITE_SOL_TAB_CLOSE_GROUP_DEBUG?: string
    readonly VITE_SOL_TAB_CLOSE_GROUP_DEBUG_URL?: string
    readonly VITE_SOL_TAB_FLICKER_DEBUG?: string
    readonly VITE_SOL_TAB_FLICKER_DEBUG_URL?: string
    readonly VITE_SOL_SHORTCUT_DEBUG?: string
    readonly VITE_SOL_SHORTCUT_DEBUG_URL?: string
  }

  interface ImportMeta {
    readonly env: ImportMetaEnv
  }

  type BrowserShellBenchmarkTabSnapshot = {
    tabId: number
    url: string
    title: string
    active: boolean
    loading: boolean
  }

  type BrowserShellBenchmarkTabLoadResult = {
    tabId: number
    status: 'settled' | 'timeout' | 'missing'
    url: string
    title: string
    loading: boolean
    elapsedMs: number
  }

  type BrowserShellBenchmarkOpenTabSetRequest = {
    activeUrl: string
    backgroundUrls?: string[]
    timeoutMs?: number
  }

  type BrowserShellBenchmarkOpenTabSetResponse = {
    activeTabId: number | null
    backgroundTabIds: number[]
    loadResults: BrowserShellBenchmarkTabLoadResult[]
    snapshot: BrowserShellBenchmarkTabSnapshot[]
  }

  type BrowserShellBenchmarkSplitLeafSnapshot = {
    cellId: string
    tabId: number
  }

  type BrowserShellBenchmarkSplitResponse = {
    leaves: BrowserShellBenchmarkSplitLeafSnapshot[]
    snapshot: BrowserShellBenchmarkTabSnapshot[]
  }

  type BrowserShellBenchmarkLifecycleSnapshot = {
    tabId: number
    url: string
    title: string
    active: boolean
    loading: boolean
    frozen: boolean
    discarded: boolean
    autoDiscardable: boolean
    boundToViewport: boolean
    viewportVisible: boolean
    pageVisible: boolean
    guestFocused: boolean
    lifecycleVisibility: string
    audible: boolean
    muted: boolean
    surfaceDiagnostics?: BrowserShellBenchmarkSurfaceDiagnostics | null
  }

  type BrowserShellBenchmarkFrameSinkDiagnostics = {
    valid: boolean
    key: string
    clientId: number
    sinkId: number
  }

  type BrowserShellBenchmarkRenderProcessDiagnostics = {
    childProcessId: number
    deprecatedProcessId: number
    osProcessId: number
    ready: boolean
    priority: string
    priorityValue: number
    hasPriorityOverride: boolean
  }

  type BrowserShellBenchmarkSurfaceMediaDiagnostics = {
    audible: boolean
    muted: boolean
    capturingAudio: boolean
    capturingVideo: boolean
    capturingTab: boolean
    capturingWindow: boolean
    capturingDisplay: boolean
    beingMirrored: boolean
    beingCaptured: boolean
  }

  type BrowserShellBenchmarkVisibleUnfocusedLifecycleDiagnostics = {
    action: string
    reason: string
    candidate: boolean
    protected: boolean
    quietDelayRemainingMs: number
  }

  type BrowserShellBenchmarkSurfaceFrameDiagnostics = {
    frameSink: BrowserShellBenchmarkFrameSinkDiagnostics
    frameSinkId: string
    isMainFrame: boolean
    isLive: boolean
    lifecycleState: string
    url: string
    frameTreeNodeId: number
    processId: number
    deprecatedProcessId: number
    osProcessId: number
    processReady: boolean
    processPriority: string
    processPriorityValue: number
    processHasPriorityOverride: boolean
    routingId: number
  }

  type BrowserShellBenchmarkSurfaceOwnerDiagnostics = {
    frameSinkId: string
    kind: string
    tabUrl: string
    tabTitle: string
    frameUrl: string
    frameLifecycleState: string
    lifecycleVisibility: string
    active: boolean
    guestFocused: boolean
    frozen: boolean
    discarded: boolean
    boundToViewport: boolean
    viewportVisible: boolean
    pageVisible: boolean
    isMainFrame: boolean
    isLive: boolean
    frameTreeNodeId: number
    processId: number
    deprecatedProcessId: number
    osProcessId: number
    processReady: boolean
    processPriority: string
    processPriorityValue: number
    processHasPriorityOverride: boolean
    routingId: number
    sequence: number
    lastSeenAgeMs: number
    firstSeenAgeMs: number
  }

  type BrowserShellBenchmarkSurfaceDiagnostics = {
    webContentsId: number
    url: string
    title: string
    active: boolean
    guestFocused: boolean
    frozen: boolean
    discarded: boolean
    boundToViewport: boolean
    viewportVisible: boolean
    pageVisible: boolean
    lifecycleVisibility: string
    rootFrameSink: BrowserShellBenchmarkFrameSinkDiagnostics
    rootFrameSinkId: string
    primaryMainFrameProcess: BrowserShellBenchmarkRenderProcessDiagnostics
    rendererProcesses: BrowserShellBenchmarkRenderProcessDiagnostics[]
    media: BrowserShellBenchmarkSurfaceMediaDiagnostics
    visibleUnfocusedLifecycle: BrowserShellBenchmarkVisibleUnfocusedLifecycleDiagnostics
    visibleUnfocusedPriorityBudgetState: string
    visibleUnfocusedPriorityBudgetEnabled: boolean
    visibleUnfocusedPriorityBudgetProcessCount: number
    visibleUnfocusedPriorityBudgetScheduleCount: number
    visibleUnfocusedPriorityBudgetApplyCount: number
    visibleUnfocusedPriorityBudgetClearCount: number
    visibleUnfocusedPriorityBudgetBlockedCount: number
    visibleUnfocusedPriorityBudgetDelayMs: number
    visibleUnfocusedPriorityBudgetLastAppliedAgeMs: number
    frames: BrowserShellBenchmarkSurfaceFrameDiagnostics[]
    recentOwners: BrowserShellBenchmarkSurfaceOwnerDiagnostics[]
    localSurfaceIdChangeCountSinceBound: number
    metadataAfterActivationCountSinceBound: number
    lastBoundToViewportAgeMs: number
  }

  type BrowserShellBenchmarkFreezeBackgroundResult = {
    requestedFrozen: boolean
    activeTabId: number | null
    total: number
    changed: number
    succeeded: number
    failed: number
    snapshot: BrowserShellBenchmarkLifecycleSnapshot[]
  }

  type BrowserShellBenchmarkPageDiagnosticsRequest = {
    script: string
    pageVisibleOnly?: boolean
    limit?: number
    pageTimeoutMs?: number
  }

  type BrowserShellBenchmarkPageDiagnosticsResult = {
    tabId: number
    url: string
    title: string
    active: boolean
    pageVisible: boolean
    guestFocused: boolean
    lifecycleVisibility: string
    diagnostics: unknown | null
    error?: string
  }

  type BrowserShellBenchmarkDiagnosticDetail = Record<string, unknown>

  type BrowserShellBenchmarkDiagnosticEvent = {
    name: string
    atMs: number
    durationMs?: number
    detail?: BrowserShellBenchmarkDiagnosticDetail
  }

  type BrowserShellBenchmarkDiagnosticsSnapshot = {
    events: BrowserShellBenchmarkDiagnosticEvent[]
  }

  type BrowserShellBenchmarkDiagnosticsStore = {
    events: BrowserShellBenchmarkDiagnosticEvent[]
  }

  interface BrowserShellBenchmarkBridge {
    snapshot: () => BrowserShellBenchmarkTabSnapshot[]
    openTabSet: (
      request: BrowserShellBenchmarkOpenTabSetRequest,
    ) => Promise<BrowserShellBenchmarkOpenTabSetResponse>
    focusTab: (tabId: number) => Promise<BrowserShellBenchmarkTabSnapshot[]>
    splitActiveWithTabs: (tabIds: number[]) => Promise<BrowserShellBenchmarkSplitResponse>
    focusSplitCell: (cellId: string) => Promise<BrowserShellBenchmarkSplitResponse>
    closeTabs: (tabIds: number[]) => Promise<BrowserShellBenchmarkTabSnapshot[]>
    lifecycleSnapshot: () => BrowserShellBenchmarkLifecycleSnapshot[]
    collectPageDiagnostics: (
      request: BrowserShellBenchmarkPageDiagnosticsRequest,
    ) => Promise<BrowserShellBenchmarkPageDiagnosticsResult[]>
    setBackgroundTabsFrozen: (
      frozen: boolean,
    ) => Promise<BrowserShellBenchmarkFreezeBackgroundResult>
    clearDiagnostics: () => void
    diagnostics: () => BrowserShellBenchmarkDiagnosticsSnapshot
  }

  interface Window {
    __browserShellBenchmark?: BrowserShellBenchmarkBridge
    __browserShellBenchmarkDiagnostics?: BrowserShellBenchmarkDiagnosticsStore
    __browserShellBenchmarkProfilerEnabled?: boolean
    __browserShellSplitDebugLogEnabled?: boolean
    __browserShellSplitDebugLogRunId?: string
  }

  // The Electron fork ships richer typings for the <contentview> element in
  // ../src/electron/npm/contentview-element.d.ts. That tree isn't checked
  // out in this workspace, so we declare a permissive ambient surface here
  // covering the methods/events that browser-shell actually consumes.
  // The same fork also declares `ElectronWebContents`,
  // `ElectronWebContentsNamespace`, and `window.webContents`. Minimal
  // fallback interfaces are declared below so files that reference these
  // names resolve in editor/lint environments without the upstream tree.
  // When the real `contentview-element.d.ts` is loaded, TypeScript merges
  // its additional members onto these interfaces.
  interface ElectronWebContentsFaviconImageResult {
    faviconUrl: string | null
    pngData: Uint8Array | null
    error?: string | null
  }

  interface ElectronWebContentsCloseOptions {
    waitForBeforeUnload?: boolean
  }

  interface ElectronWebContentsCloseResult {
    closed: boolean
    reason?: string
  }

  interface ElectronWebContents extends EventTarget {
    readonly id: number
    readonly browserTabId?: number
    readonly browserWindowId?: number
    readonly openerTabId?: number
    readonly url: string
    readonly title: string
    readonly loading: boolean
    readonly canGoBack: boolean
    readonly canGoForward: boolean
    readonly pinned?: boolean
    readonly highlighted?: boolean
    readonly groupId?: number
    readonly frozen?: boolean
    readonly discarded?: boolean
    readonly needsAttention?: boolean
    readonly autoDiscardable?: boolean
    readonly boundToViewport?: boolean
    readonly viewportVisible?: boolean
    readonly pageVisible?: boolean
    readonly lifecycleVisibility?: string
    readonly audible?: boolean
    readonly muted?: boolean
    readonly topEdgeColor?: string | null
    readonly isDestroyed: boolean
    getBrowserIdentity?: () => { browserTabId: number; browserWindowId: number }
    loadURL(url: string): Promise<void> | void
    executeJavaScript?(code: string): Promise<unknown>
    reload(options?: { ignoreCache?: boolean }): void
    stop(): void
    goBack(): void
    goForward(): void
    navigationHistory?: {
      getActiveIndex(): number
      getAllEntries(): Array<{
        index?: number
        url?: string
        title?: string
        faviconUrl?: string
        transition?: string
        transitionQualifiers?: string[]
        active?: boolean
      }>
      goToIndex?(index: number): boolean
    }
    moveToIndex?(index: number): boolean
    setPinned?(pinned: boolean): boolean
    setHighlighted?(highlighted: boolean): boolean
    setFrozen?(frozen: boolean): boolean
    discard?(): boolean
    setNeedsAttention?(needsAttention: boolean): boolean
    setAutoDiscardable?(autoDiscardable: boolean): boolean
    setMetadata?(metadata: unknown): boolean
    setOpener?(opener: ElectronWebContents | number | null): boolean
    setAudioMuted?(muted: boolean): void
    close?(options?: ElectronWebContentsCloseOptions): Promise<ElectronWebContentsCloseResult>
    destroy(): void
    observeState(callback: (state: ElectronWebContentsObservedState) => void): () => void
    getFaviconImage?(size?: number): Promise<ElectronWebContentsFaviconImageResult>
    getFaviconImageForPageUrl?(
      pageUrl: string,
      size?: number,
    ): Promise<ElectronWebContentsFaviconImageResult>
    readonly ready?: boolean
    whenReady?: () => Promise<void>
    favicons?: ReadonlyArray<string>
    readonly metadata?: unknown
  }

  type BrowserShellElectronWebContentsRef = number | ElectronWebContents
  type BrowserShellElectronWebContentsTabLayoutAxis = 'horizontal' | 'vertical'
  type BrowserShellElectronWebContentsTabSplitDirection = 'left' | 'right' | 'up' | 'down'
  type BrowserShellElectronWebContentsSplitTabMoveDirection = 'left' | 'right'

  interface BrowserShellElectronWebContentsTabLayoutLeaf {
    kind: 'leaf'
    id: string
    tabId: number
  }

  interface BrowserShellElectronWebContentsTabLayoutSplit {
    kind: 'split'
    id: string
    axis: BrowserShellElectronWebContentsTabLayoutAxis
    children: BrowserShellElectronWebContentsTabLayoutNode[]
    sizes?: number[]
  }

  type BrowserShellElectronWebContentsTabLayoutNode =
    | BrowserShellElectronWebContentsTabLayoutLeaf
    | BrowserShellElectronWebContentsTabLayoutSplit

  interface BrowserShellElectronWebContentsTabLayoutSlot {
    id: string
    root: BrowserShellElectronWebContentsTabLayoutNode
  }

  interface BrowserShellElectronWebContentsTabLayoutState {
    slots: BrowserShellElectronWebContentsTabLayoutSlot[]
    activeSlotId: string | null
    focusedCellId: string | null
  }

  interface BrowserShellElectronWebContentsTabLayoutSnapshot {
    layout: BrowserShellElectronWebContentsTabLayoutState
    revision: number
  }

  interface BrowserShellElectronWebContentsTabModelValidationIssue {
    code: string
    severity: 'warning' | 'error'
    message: string
    data?: Record<string, unknown>
  }

  interface BrowserShellElectronWebContentsTabModelValidationResult {
    valid: boolean
    issues: BrowserShellElectronWebContentsTabModelValidationIssue[]
  }

  type BrowserShellElectronWebContentsPlacement =
    | number
    | 'start'
    | 'end'
    | { index: number }
    | { before: BrowserShellElectronWebContentsRef }
    | { after: BrowserShellElectronWebContentsRef }

  interface BrowserShellElectronWebContentsTabGroupOptions {
    groupId?: number
    index?: number
    placement?: BrowserShellElectronWebContentsPlacement
    title?: string
    color?: string
    collapsed?: boolean
    metadata?: unknown
  }

  interface BrowserShellElectronWebContentsTabGroup {
    id: number
    groupId: number
    windowId: number
    index?: number
    collapsed: boolean
    color: string
    title?: string
    shared: boolean
    metadata?: unknown
  }

  interface BrowserShellElectronWebContentsCurrentWindowSnapshot {
    revision: number
    ids: number[]
    handles: ElectronWebContents[]
    states: Array<ElectronWebContentsObservedState & { id: number }>
    groups: BrowserShellElectronWebContentsTabGroup[]
    layout: BrowserShellElectronWebContentsTabLayoutState
    layoutRevision: number
    validation: BrowserShellElectronWebContentsTabModelValidationResult
  }

  interface BrowserShellElectronWebContentsSetTabPinnedOptions {
    index?: number
    placement?: BrowserShellElectronWebContentsPlacement
    preserveOrder?: boolean
    ungroup?: boolean
    order?: ReadonlyArray<BrowserShellElectronWebContentsRef>
  }

  type BrowserShellElectronWebContentsTabTransactionOperation =
    | {
        type: 'moveTabs'
        tabs: ReadonlyArray<BrowserShellElectronWebContentsRef>
        placement: BrowserShellElectronWebContentsPlacement
      }
    | {
        type: 'setPinned'
        tab: BrowserShellElectronWebContentsRef
        pinned: boolean
        options?: BrowserShellElectronWebContentsSetTabPinnedOptions
      }
    | {
        type: 'groupTabs'
        tabs: ReadonlyArray<BrowserShellElectronWebContentsRef>
        options?: BrowserShellElectronWebContentsTabGroupOptions
      }
    | { type: 'ungroupTabs'; tabs: ReadonlyArray<BrowserShellElectronWebContentsRef> }
    | {
        type: 'updateTabGroup'
        groupId: number
        properties: { collapsed?: boolean; color?: string; title?: string; metadata?: unknown }
        anchor?: BrowserShellElectronWebContentsRef
      }
    | { type: 'moveTabGroup'; groupId: number; index: number; anchor?: BrowserShellElectronWebContentsRef }
    | {
        type: 'setLayout'
        layout: BrowserShellElectronWebContentsTabLayoutState
        anchor?: BrowserShellElectronWebContentsRef
      }
    | {
        type: 'splitTabs'
        anchorTab: BrowserShellElectronWebContentsRef
        targetTab: BrowserShellElectronWebContentsRef
        options?: { direction?: BrowserShellElectronWebContentsTabSplitDirection }
      }
    | {
        type: 'moveSplitTab'
        tab: BrowserShellElectronWebContentsRef
        options?: { direction?: BrowserShellElectronWebContentsSplitTabMoveDirection }
      }
    | {
        type: 'unsplitTab'
        tab: BrowserShellElectronWebContentsRef
        options?: { closeEmptyWindow?: boolean }
      }
    | {
        type: 'setSplitSizes'
        splitId: string
        sizes: readonly number[]
        anchor?: BrowserShellElectronWebContentsRef
      }

  interface BrowserShellElectronWebContentsTabTransaction {
    label?: string
    operations: ReadonlyArray<BrowserShellElectronWebContentsTabTransactionOperation>
  }

  interface BrowserShellElectronWebContentsSplitTabWithNewTabResult {
    tab: ElectronWebContents
    layout: BrowserShellElectronWebContentsTabLayoutState
    snapshot: BrowserShellElectronWebContentsCurrentWindowSnapshot
  }

  interface BrowserShellElectronWebContentsMoveSplitTabResult {
    layout: BrowserShellElectronWebContentsTabLayoutState
    snapshot: BrowserShellElectronWebContentsCurrentWindowSnapshot
    moved: boolean
  }

  type BrowserShellElectronWebContentsCreateTabGroup =
    | number
    | 'inherit-opener'
    | 'none'
    | BrowserShellElectronWebContentsTabGroupOptions
    | null

  interface BrowserShellElectronWebContentsCreateTabOptions {
    url?: string
    partition?: string
    allowPopups?: boolean
    allowChromeHistory?: boolean
    allowChromeSettings?: boolean
    allowChromeWebUI?: boolean
    browserName?: string
    browserLogo?: string
    webPreferences?: string
    preload?: string
    preloadPath?: string
    muted?: boolean
    active?: boolean
    opener?: BrowserShellElectronWebContentsRef | null
    placement?: BrowserShellElectronWebContentsPlacement
    group?: BrowserShellElectronWebContentsCreateTabGroup
    pinned?: boolean
    initialObservedState?: Partial<ElectronWebContentsObservedState>
    initialHydration?: 'full' | 'identity' | 'none'
    metadata?: unknown
  }

  interface BrowserShellElectronWebContentsMoveTabsResult {
    handles: ElectronWebContents[]
    order: number[]
  }

  interface BrowserShellElectronWebContentsDuplicateTabOptions
    extends Omit<
      BrowserShellElectronWebContentsCreateTabOptions,
      'url' | 'opener' | 'group' | 'placement' | 'pinned' | 'muted'
    > {
    placement?: BrowserShellElectronWebContentsPlacement | 'after-source'
    group?: BrowserShellElectronWebContentsCreateTabGroup | 'same'
    pinned?: boolean | 'same'
    muted?: boolean | 'same'
  }

  interface ElectronWebContentsNamespace {
    create(options: {
      url?: string
      partition?: string
      allowPopups?: boolean
      allowChromeHistory?: boolean
      allowChromeSettings?: boolean
      allowChromeWebUI?: boolean
      browserName?: string
      browserLogo?: string
      webPreferences?: string
      preload?: string
      preloadPath?: string
    }): ElectronWebContents
    createTab(options?: BrowserShellElectronWebContentsCreateTabOptions): ElectronWebContents
    moveTabs(
      tabs: ReadonlyArray<BrowserShellElectronWebContentsRef>,
      options: { placement: BrowserShellElectronWebContentsPlacement },
    ): BrowserShellElectronWebContentsMoveTabsResult
    duplicateTab(
      source: BrowserShellElectronWebContentsRef,
      options?: BrowserShellElectronWebContentsDuplicateTabOptions,
    ): ElectronWebContents
    fromId(
      id: number,
      options?: { adopt?: boolean; index?: number },
    ): ElectronWebContents | null
    getFaviconImageForWebContents?(
      webContentsId: number,
      size?: number,
    ): Promise<ElectronWebContentsFaviconImageResult>
    getFaviconImageForPageUrlForWebContents?(
      webContentsId: number,
      pageUrl: string,
      size?: number,
    ): Promise<ElectronWebContentsFaviconImageResult>
    getAll(options?: { adopt?: boolean }): ElectronWebContents[]
    restoreWindowSession(
      session: BrowserShellTabSessionSnapshot,
      options?: {
        partition?: string
        allowPopups?: boolean
        allowChromeHistory?: boolean
        allowChromeSettings?: boolean
        allowChromeWebUI?: boolean
        browserName?: string
        browserLogo?: string
        webPreferences?: string
        preloadPath?: string
        maxTabs?: number
      },
    ): {
      handles: ElectronWebContents[]
      active: ElectronWebContents | null
      activeIndex: number
      groups: Array<{
        id: number
        groupId: number
        windowId: number
        index?: number
        collapsed: boolean
        color: string
        title?: string
        shared: boolean
        metadata?: unknown
      }>
      groupIdMap: Record<string, number>
      layout: BrowserShellElectronWebContentsTabLayoutState
      snapshot: BrowserShellElectronWebContentsCurrentWindowSnapshot
      errors: string[]
    }
    onCurrentWindowChanged(callback: (webContentsIds: number[]) => void): () => void
    getCurrentWindowSnapshot(
      anchor?: BrowserShellElectronWebContentsRef,
    ): BrowserShellElectronWebContentsCurrentWindowSnapshot
    onCurrentWindowSnapshotChanged(
      callback: (snapshot: BrowserShellElectronWebContentsCurrentWindowSnapshot) => void,
    ): () => void
    validateCurrentWindowTabModel(
      anchor?: BrowserShellElectronWebContentsRef,
    ): BrowserShellElectronWebContentsTabModelValidationResult
    performTabTransaction<T>(operation: () => T): T
    applyTabTransaction(
      transaction: BrowserShellElectronWebContentsTabTransaction,
    ): BrowserShellElectronWebContentsCurrentWindowSnapshot
    getTabLayoutSnapshot(
      anchor?: BrowserShellElectronWebContentsRef,
    ): BrowserShellElectronWebContentsTabLayoutSnapshot
    setTabLayoutSnapshot(
      layout: BrowserShellElectronWebContentsTabLayoutState,
      anchor?: BrowserShellElectronWebContentsRef,
    ): BrowserShellElectronWebContentsTabLayoutSnapshot
    onCurrentWindowLayoutChanged(
      callback: (layout: BrowserShellElectronWebContentsTabLayoutState, revision: number) => void,
    ): () => void
    splitTabs(
      anchorTab: BrowserShellElectronWebContentsRef,
      targetTab: BrowserShellElectronWebContentsRef,
      options?: { direction?: BrowserShellElectronWebContentsTabSplitDirection },
    ): BrowserShellElectronWebContentsTabLayoutState
    moveSplitTab(
      tab: BrowserShellElectronWebContentsRef,
      options?: { direction?: BrowserShellElectronWebContentsSplitTabMoveDirection },
    ): BrowserShellElectronWebContentsMoveSplitTabResult
    splitTabWithNewTab(
      anchorTab: BrowserShellElectronWebContentsRef,
      createOptions?: BrowserShellElectronWebContentsCreateTabOptions,
      options?: { direction?: BrowserShellElectronWebContentsTabSplitDirection },
    ): BrowserShellElectronWebContentsSplitTabWithNewTabResult
    unsplitTab(
      tab: BrowserShellElectronWebContentsRef,
      options?: { closeEmptyWindow?: boolean },
    ): BrowserShellElectronWebContentsTabLayoutState
    setSplitSizes(
      splitId: string,
      sizes: readonly number[],
      anchor?: BrowserShellElectronWebContentsRef,
    ): BrowserShellElectronWebContentsTabLayoutState
    groupTabs(
      tabs: ReadonlyArray<BrowserShellElectronWebContentsRef>,
      options?: BrowserShellElectronWebContentsTabGroupOptions,
    ): number
    ungroupTabs(tabs: ReadonlyArray<BrowserShellElectronWebContentsRef>): boolean
    setTabPinned(
      tab: BrowserShellElectronWebContentsRef,
      pinned: boolean,
      options?: BrowserShellElectronWebContentsSetTabPinnedOptions,
    ): boolean
    getTabGroups(anchor?: BrowserShellElectronWebContentsRef): Array<{
      id: number
      groupId: number
      windowId: number
      index?: number
      collapsed: boolean
      color: string
      title?: string
      shared: boolean
      metadata?: unknown
    }>
    updateTabGroup(
      groupId: number,
      properties: { collapsed?: boolean; color?: string; title?: string; metadata?: unknown },
      anchor?: BrowserShellElectronWebContentsRef,
    ): {
      id: number
      groupId: number
      windowId: number
      index?: number
      collapsed: boolean
      color: string
      title?: string
      shared: boolean
      metadata?: unknown
    }
    moveTabGroup(
      groupId: number,
      index: number,
      anchor?: BrowserShellElectronWebContentsRef,
    ): {
      id: number
      groupId: number
      windowId: number
      index?: number
      collapsed: boolean
      color: string
      title?: string
      shared: boolean
      metadata?: unknown
    }
    deleteTabGroup(
      groupId: number,
      anchor?: BrowserShellElectronWebContentsRef,
    ): boolean
  }

  interface ContentViewElement extends HTMLElement {
    src?: string
    partition?: string
    preload?: string
    useragent?: string
    browserLogo?: string
    browserName?: string
    devToolsOpened?: boolean
    readonly webContents?: ElectronWebContents
    bindWebContents(webContents: ElectronWebContents): Promise<void>
    unbindWebContents(): Promise<void>
    /**
     * Flushes the native viewport bounds from the element's current DOM
     * rectangle. Use after moving an already-bound contentview without a
     * resize, such as split-pane reordering.
     */
    syncViewportRect?(): boolean
    send?(channel: string, payload?: unknown): void
    getBoundWebContentsId?(): number | undefined
    focusGuest?(): boolean
    whenReady?(): Promise<void>
    loadURL(url: string): Promise<void>
    reload(): void
    reloadIgnoringCache?(): void
    stop(): void
    goBack(): void
    goForward(): void
    getURL(): string
    getTitle(): string
    getWebContentsId(): number
    getZoomFactor?(): number
    setZoomFactor?(factor: number): void
    getZoomLevel?(): number
    setZoomLevel?(level: number): void
    openDevTools(options?: { mode?: 'right' | 'bottom' | 'detach' | 'undocked'; activate?: boolean; title?: string }): void
    closeDevTools(): void
    send(channel: string, ...args: unknown[]): void
    sendToInternalPage(channel: string, payload?: unknown): void
    executeJavaScript<T = unknown>(code: string, userGesture?: boolean): Promise<T>
    observeState(callback: (state: ElectronWebContentsObservedState) => void): () => void
    capturePage(rect?: { x: number; y: number; width: number; height: number }): Promise<Uint8Array | null>
    navigation: { classifyInput(query: string): Promise<unknown> }
    cookies: { clear(opts: { url: string }): Promise<void> }
    storage: { clearAll(): Promise<void> }
    print?: {
      openPreview(): Promise<boolean>
    }
    contentSettings: {
      get(type: string, url: string): Promise<unknown>
      set(type: string, pattern: string, value: string): Promise<void>
    }
  }

  interface ContentViewInternalPageReadyEvent extends Event {
    page?: { pattern?: string }
  }

  type ContentViewState = ElectronWebContentsObservedState

  interface ContentViewDomReadyEvent extends Event {
    webContentsId?: number
  }

  interface ContentViewDidNavigateEvent extends Event {
    url?: string
    isMainFrame?: boolean
    webContentsId?: number
  }

  interface ContentViewInternalPageMessageEvent extends Event {
    channel: string
    args: unknown
  }

  interface Window {
    webContents?: ElectronWebContentsNamespace
    __browserShellExtensionActionIconUrls?: Map<string, string>
    browserShell: {
      platform: {
        os: NodeJS.Platform
        macOSMajorVersion: number | null
      }
      debugLog: (payload: {
        runId: string
        hypothesisId: string
        location: string
        message: string
        data: Record<string, unknown>
      }) => Promise<boolean>
      /**
       * Resolve a dropped/picked File to its absolute filesystem path via
       * webUtils.getPathForFile. Optional: absent when the page runs against
       * a stale preload that predates the helper.
       */
      getPathForFile?: (file: File) => string
      beginTabTearOutPreview: (request: BeginTearOutPreviewRequest) => Promise<BeginTearOutPreviewResponse>
      beginTabTearOutLift: (request: BeginTearOutPreviewLiftRequest) => Promise<boolean>
      returnTabTearOutToDockedReplica: (request: ReturnTearOutToDockedReplicaRequest) => Promise<boolean>
      primeTabTearOutPreview: (request?: PrimeTearOutPreviewRequest) => Promise<void>
      discardTabTearOutPrime: () => Promise<void>
      consumePendingTabTearOut: () => Promise<PendingTearOutAdoption | null>
      openPagePopupWindow: (
        request: BrowserShellOpenPagePopupWindowRequest,
      ) => Promise<BrowserShellOpenPagePopupWindowResponse>
      dispatchSplitContentViewClickThrough: (
        request: SplitContentViewClickThroughRequest,
      ) => Promise<SplitContentViewClickThroughResponse>
      onPagePopupCompleted: (callback: (event: BrowserShellPagePopupCompletedEvent) => void) => () => void
      hasPendingTabTearOut: () => boolean
      cancelTabTearOutPreview: (request: CancelTearOutPreviewRequest) => Promise<void>
      getTabTearOutSplitIntent: (request: GetTearOutSplitIntentRequest) => Promise<'left' | 'right' | null>
      commitTabTearOut: (request: CommitTearOutPreviewRequest) => Promise<void>
      markTabTearOutTargetAdopted: (request: TargetTearOutAdoptedRequest) => Promise<void>
      onTabTearOutPendingAdoption: (callback: (payload: { previewSessionId: string }) => void) => () => void
      publishTearOutTargetBarLayout: (request: TearOutTargetBarLayoutRequest) => void
      performTearOutHapticFeedback: (pattern: TearOutHapticPattern) => void
      onTearOutTargetHoverEnter: (
        callback: (event: TearOutTargetHoverEnterEvent) => void,
      ) => () => void
      onTearOutTargetHoverUpdate: (
        callback: (event: TearOutTargetHoverUpdateEvent) => void,
      ) => () => void
      onTearOutTargetHoverLeave: (
        callback: (event: TearOutTargetHoverLeaveEvent) => void,
      ) => () => void
      onTearOutTargetCommit: (
        callback: (event: TearOutTargetCommitEvent) => void,
      ) => () => void
      onTearOutSourceHoverState: (
        callback: (event: TearOutSourceHoverStateEvent) => void,
      ) => () => void
      updateTabTearOutPreview: (request: UpdateTearOutPreviewRequest) => Promise<void>
      getTabTearOutDebugConfig: () => Promise<TabTearOutDebugConfig>
      updateTabTearOutDebugConfig: (
        patch: DeepPartial<TabTearOutDebugConfig>,
      ) => Promise<TabTearOutDebugConfig>
      resetTabTearOutDebugConfig: () => Promise<TabTearOutDebugConfig>
      getTabTearOutDebugRuns: () => Promise<ParsedTabTearOutProbeRun[]>
      getTabTearOutDebugExport: (
        format: TabTearOutDebugExportFormat,
      ) => Promise<string>

      startTabSwitcher: (request: TabSwitcherStartRequest) => Promise<boolean>
      updateTabSwitcher: (request: TabSwitcherUpdateRequest) => Promise<boolean>
      setTabSwitcherIndex: (request: TabSwitcherSetIndexRequest) => Promise<boolean>
      endTabSwitcher: (request: TabSwitcherEndRequest) => Promise<boolean>
      // #region DEBUG
      logTabSwitcherDebug?: (entry: {
        hypothesis: string
        event: string
        data?: Record<string, unknown>
      }) => Promise<void>
      // #endregion DEBUG
      resolveTabSwitcherFavicon: (url: string) => Promise<string | null>
      onTabSwitcherInput: (callback: (event: TabSwitcherInputEvent) => void) => () => void

      onBrowserShortcut: (callback: (event: BrowserShortcutTriggerEvent) => void) => () => void
      onRestoreRecentlyClosedEntry: (
        callback: (event: BrowserShellRecentlyClosedEntryRestoreEvent) => void,
      ) => () => void
      getKeybindingsSnapshot: () => Promise<BrowserKeybindingsSnapshot>
      setKeybinding: (commandId: BrowserShortcutId, accelerator: string | null) => Promise<BrowserKeybindingsSnapshot>
      resetKeybinding: (commandId: BrowserShortcutId) => Promise<BrowserKeybindingsSnapshot>
      resetAllKeybindings: () => Promise<BrowserKeybindingsSnapshot>
      setKeybindingConflictPolicy: (
        commandId: BrowserShortcutId,
        policy: BrowserShortcutConflictPolicy,
      ) => Promise<BrowserKeybindingsSnapshot>
      onKeybindingsUpdated: (callback: (snapshot: BrowserKeybindingsSnapshot) => void) => () => void
      getContentViewKeybindingsPreloadPath: () => string
      setChatPanelEscapeShortcutActive: (active: boolean) => void
      focusBrowserShellHost: () => Promise<boolean>
      showFindInPage: (request: FindInPageShowRequest) => Promise<boolean>
      updateFindInPage: (request: FindInPageUpdateRequest) => Promise<boolean>
      hideFindInPage: (request: FindInPageHideRequest) => Promise<boolean>
      onFindInPageEvent: (callback: (event: FindInPageNativeEvent) => void) => () => void

      openSettings: (options?: SettingsWindowShowOptions) => Promise<void>
      getDefaultBrowserStatus: () => Promise<import('@shared/default-browser/contracts').DefaultBrowserStatus>
      setDefaultBrowser: () => Promise<import('@shared/default-browser/contracts').SetDefaultBrowserResponse>
      openPwaAppWindow: (request: PwaOpenAppWindowRequest) => Promise<PwaOpenAppWindowResponse>
      confirmOpenPwaAppWindow: (request: PwaConfirmOpenAppWindowRequest) => Promise<PwaConfirmOpenAppWindowResponse>
      confirmInstallPwa: (request: PwaConfirmInstallRequest) => Promise<PwaConfirmInstallResponse>
      confirmInstallExtension: (
        request: BrowserShellExtensionInstallConfirmRequest,
      ) => Promise<BrowserShellExtensionInstallConfirmResponse>
      getExtensionBrowserDisplayName: () => Promise<BrowserShellExtensionBrowserDisplayNameResponse>
      openPrivateWindow: (
        request?: BrowserShellOpenPrivateWindowRequest,
      ) => Promise<BrowserShellOpenPrivateWindowResponse>
      closePrivateWindows: () => Promise<BrowserShellClosePrivateWindowsResponse>
      contentBlocking: {
        getSiteState: (
          request: BrowserShellContentBlockingSiteRequest,
        ) => Promise<BrowserShellContentBlockingSiteState>
        setSiteEnabled: (
          request: BrowserShellContentBlockingSetSiteEnabledRequest,
        ) => Promise<BrowserShellContentBlockingSiteState>
      }
      getPwaWindowContext: () => Promise<PwaWindowContext>
      openDevToolsWindow: (request: DevToolsWindowRequest) => Promise<DevToolsWindowResponse>
      closeDevToolsWindow: (request: DevToolsWindowRequest) => Promise<boolean>
      getSettingsPreferences: () => Promise<Record<string, unknown>>
      getSettingsPreferencesSync: () => Record<string, unknown> | null
      updateSettingsPreferences: (updates: Record<string, unknown>) => Promise<Record<string, unknown>>
      setDefaultChatModel: (model: string) => Promise<Record<string, unknown>>
      setTrafficLightsVisible: (visible: boolean) => Promise<boolean>
      onSettingsPreferencesUpdated: (callback: (preferences: Record<string, unknown>) => void) => () => void
      showAuthDialog: (
        request: BrowserShellAuthDialogRequest,
      ) => Promise<BrowserShellAuthDialogResponse>
      showJavaScriptDialog: (
        request: BrowserShellJavaScriptDialogRequest,
      ) => Promise<BrowserShellJavaScriptDialogResponse>
      showChooserDialog: (
        request: BrowserShellChooserDialogRequest,
      ) => Promise<BrowserShellChooserDialogResponse>
      updateChooserDialog: (
        promptId: string,
        request: BrowserShellChooserDialogRequest,
      ) => Promise<boolean>
      hideChooserDialog: (promptId: string) => Promise<boolean>
      showFileDialog: (
        request: BrowserShellFileDialogRequest,
      ) => Promise<BrowserShellFileDialogResponse>
      showExternalProtocolDialog: (
        request: ExternalProtocolDialogRequest,
      ) => Promise<ExternalProtocolDialogResponse>
      showProtocolHandlerPickerDialog: (
        request: ProtocolHandlerPickerDialogRequest,
      ) => Promise<ProtocolHandlerPickerDialogResponse>
      showRepostFormDialog: (
        request: RepostFormDialogRequest,
      ) => Promise<RepostFormDialogResponse>
      showSecurityInterstitial: (
        request: BrowserShellSecurityInterstitialRequest,
      ) => Promise<BrowserShellSecurityInterstitialResponse>
      showTranslationOffer: (
        request: TranslationShowOfferRequest,
      ) => Promise<TranslationShowOfferResponse>
      nativeBrowser: {
        getTabsSnapshot: () => Promise<NativeBrowserTabsSnapshot>
        onTabsChanged: (callback: (snapshot: NativeBrowserTabsSnapshot) => void) => () => void
        setActive: (request: NativeBrowserTabMutation) => Promise<unknown>
        setPinned: (request: NativeBrowserTabBooleanMutation) => Promise<unknown>
        setMuted: (request: NativeBrowserTabBooleanMutation) => Promise<unknown>
        setHighlighted: (request: NativeBrowserTabBooleanMutation) => Promise<unknown>
        setFrozen: (request: NativeBrowserTabBooleanMutation) => Promise<unknown>
        setAutoDiscardable: (request: NativeBrowserTabBooleanMutation) => Promise<unknown>
        move: (request: NativeBrowserTabMoveRequest) => Promise<unknown>
        close: (request: NativeBrowserTabMutation) => Promise<boolean>
        duplicate: (request: NativeBrowserTabMutation) => Promise<unknown>
        navigate: (request: NativeBrowserTabNavigateRequest) => Promise<unknown>
        reload: (request: NativeBrowserTabReloadRequest) => Promise<unknown>
        goBack: (request: NativeBrowserTabMutation) => Promise<unknown>
        goForward: (request: NativeBrowserTabMutation) => Promise<unknown>
        stop: (request: NativeBrowserTabMutation) => Promise<unknown>
        groupTabs: (request: NativeBrowserGroupTabsRequest) => Promise<unknown>
        ungroupTabs: (request: NativeBrowserUngroupTabsRequest) => Promise<boolean>
        updateGroup: (request: NativeBrowserUpdateGroupRequest) => Promise<unknown>
        moveGroup: (request: NativeBrowserMoveGroupRequest) => Promise<unknown>
        getSession: () => Promise<unknown>
        getSessionWindow: (request?: NativeBrowserSessionWindowRequest) => Promise<unknown>
        getSessionWindows: () => Promise<unknown>
        setSessionWindow: (request: NativeBrowserSetSessionWindowRequest) => Promise<unknown>
        getRecentlyClosed: () => Promise<unknown>
        getSavedGroups: () => Promise<unknown[]>
        saveGroup: (groupId: number) => Promise<unknown>
        openSavedGroup: (request: NativeBrowserOpenSavedGroupRequest) => Promise<unknown>
        removeSavedGroup: (request: NativeBrowserSavedGroupRequest) => Promise<boolean>
        getCredentialSuggestions: (
          request: NativeBrowserCredentialSuggestionsRequest,
        ) => Promise<NativeBrowserCredentialSuggestionsResponse>
        chooseCredential: (
          request: NativeBrowserCredentialChooseRequest,
        ) => Promise<NativeBrowserCredentialChooseResponse>
        fillCredential: (
          request: NativeBrowserCredentialFillRequest,
        ) => Promise<NativeBrowserCredentialFillResponse>
      }
      extensions: {
        list: () => Promise<unknown[]>
        load: (request: BrowserShellExtensionLoadRequest) => Promise<unknown>
        remove: (request: BrowserShellExtensionRemoveRequest) => Promise<boolean>
        getActions: (request?: BrowserShellExtensionTabScopedRequest) => Promise<unknown[]>
        executeAction: (request: BrowserShellExtensionExecuteActionRequest) => Promise<unknown>
        getCommands: (request?: BrowserShellExtensionTabScopedRequest) => Promise<unknown[]>
        executeCommand: (request: BrowserShellExtensionExecuteCommandRequest) => Promise<unknown>
        getIncognitoAccess: () => Promise<unknown[]>
        setIncognitoAccess: (request: BrowserShellExtensionSetIncognitoAccessRequest) => Promise<boolean>
        onChanged: (callback: (payload: unknown) => void) => () => void
        onActionUpdated: (callback: (payload: unknown) => void) => () => void
        onCommandUpdated: (callback: (payload: unknown) => void) => () => void
        onCommandShortcutSuspensionChanged: (callback: (payload: unknown) => void) => () => void
      }
      extensionActions: {
        list: (
          request: BrowserShellExtensionActionListRequest,
        ) => Promise<BrowserShellExtensionActionListResponse>
        execute: (
          request: BrowserShellExtensionActionExecuteRequest,
        ) => Promise<BrowserShellExtensionActionExecuteResponse>
        showPopup: (
          request: BrowserShellExtensionActionShowPopupRequest,
        ) => Promise<BrowserShellExtensionActionShowPopupResponse>
        hidePopup: (
          request?: BrowserShellExtensionActionHidePopupRequest,
        ) => Promise<boolean>
        inspectPopup: (
          request?: BrowserShellExtensionActionInspectPopupRequest,
        ) => Promise<BrowserShellExtensionActionInspectPopupResponse>
        setPinned: (
          request: BrowserShellExtensionActionSetPinnedRequest,
        ) => Promise<BrowserShellExtensionActionSetPinnedResponse>
        showMenu: (
          request: BrowserShellExtensionActionMenuShowRequest,
        ) => Promise<BrowserShellExtensionActionMenuShowResponse>
        showContextMenu: (
          request: BrowserShellExtensionActionContextMenuShowRequest,
        ) => Promise<BrowserShellExtensionActionContextMenuShowResponse>
        onChanged: (
          callback: (event: BrowserShellExtensionActionsChangedEvent) => void,
        ) => () => void
        onPopupClosed: (
          callback: (event: BrowserShellExtensionActionPopupClosedEvent) => void,
        ) => () => void
      }
      print: {
        tab: (request: BrowserShellPrintTabRequest) => Promise<BrowserShellPrintTabResponse>
        tabToPdf: (request: BrowserShellPrintTabToPdfRequest) => Promise<BrowserShellPrintTabToPdfResponse>
      }
      showPrintPreviewSurface: (
        request: PrintPreviewShowSurfaceRequest,
      ) => Promise<PrintPreviewShowSurfaceResponse>
      closePrintPreviewSurface: (
        request?: PrintPreviewCloseSurfaceRequest,
      ) => Promise<boolean>
      updates: {
        getState: () => Promise<BrowserShellUpdateState>
        check: () => Promise<BrowserShellUpdateActionResult>
        download: () => Promise<BrowserShellUpdateActionResult>
        install: () => Promise<BrowserShellUpdateActionResult>
        setChannel: (channel: DesktopUpdateChannel) => Promise<BrowserShellUpdateActionResult>
        onState: (callback: (state: BrowserShellUpdateState) => void) => () => void
      }

      showPermissionPopover: (
        request: PermissionPopoverRequest,
      ) => Promise<PermissionPopoverDecision>
      hidePermissionPopover: () => Promise<boolean>

      showBookmarkPopover: (
        request: BookmarkPopoverShowRequest,
      ) => Promise<BookmarkPopoverShowResponse>
      hideBookmarkPopover: (request: BookmarkPopoverHideRequest) => Promise<boolean>
      showBookmarkContextMenu: (
        request: BookmarkContextMenuShowRequest,
      ) => Promise<BookmarkContextMenuShowResponse>
      showBookmarkBarContextMenu: (
        request: BookmarkBarContextMenuShowRequest,
      ) => Promise<BookmarkBarContextMenuShowResponse>
      showBookmarkOverflowMenu: (
        request: BookmarkOverflowMenuShowRequest,
      ) => Promise<BookmarkOverflowMenuShowResponse>
      hideBookmarkOverflowMenu: () => Promise<boolean>

      showSiteMenu: (request: SiteMenuShowRequest) => Promise<SiteMenuShowResponse>
      showSiteCertificatePanel: (
        request: SiteMenuShowCertificateRequest,
      ) => Promise<SiteMenuShowCertificateResponse>
      showNavigationHistoryMenu: (
        request: NavigationHistoryMenuShowRequest,
      ) => Promise<NavigationHistoryMenuShowResponse>

      showTabSearchPopover: (
        request: TabSearchPopoverShowRequest,
      ) => Promise<TabSearchPopoverShowResponse>
      showTabContextMenu: (
        request: TabContextMenuShowRequest,
      ) => Promise<TabContextMenuShowResponse>
      consumeInitialTabSession: () => BrowserShellTabSessionSnapshot | null
      loadTabSession: () => Promise<BrowserShellTabSessionSnapshot | null>
      saveTabSession: (snapshot: BrowserShellTabSessionSnapshot) => Promise<boolean>
      onFlushTabSession: (callback: (requestId: string) => void) => () => void
      completeTabSessionFlush: (requestId: string, ok: boolean) => void
      recordRecentlyClosedTab: (
        request: BrowserShellRecentlyClosedTabRecordRequest,
      ) => Promise<BrowserShellRecentlyClosedTabEntry | null>
      recordRecentlyClosedTabGroup: (
        request: BrowserShellRecentlyClosedTabGroupRecordRequest,
      ) => Promise<BrowserShellRecentlyClosedTabGroupEntry | null>
      listRecentlyClosedTabs: (
        request?: BrowserShellRecentlyClosedTabsListRequest,
      ) => Promise<BrowserShellRecentlyClosedTabsSnapshot>
      clearRecentlyClosedTabs: () => Promise<BrowserShellRecentlyClosedTabsSnapshot>
      removeRecentlyClosedEntry: (
        request: BrowserShellRecentlyClosedEntryRemoveRequest,
      ) => Promise<BrowserShellRecentlyClosedTabsSnapshot>
      restoreRecentlyClosedWindow: (
        request: BrowserShellRecentlyClosedWindowRestoreRequest,
      ) => Promise<BrowserShellRecentlyClosedWindowRestoreResponse>
      listSavedTabGroups: (
        request?: BrowserShellSavedTabGroupsListRequest,
      ) => Promise<BrowserShellSavedTabGroup[]>
      saveTabGroup: (
        request: BrowserShellSavedTabGroupSaveRequest,
      ) => Promise<BrowserShellSavedTabGroup | null>
      openSavedTabGroup: (
        request: BrowserShellSavedTabGroupOpenRequest,
      ) => Promise<BrowserShellSavedTabGroupOpenResponse>
      removeSavedTabGroup: (
        request: BrowserShellSavedTabGroupRemoveRequest,
      ) => Promise<BrowserShellSavedTabGroupRemoveResponse>
      hideTabSearchPopover: (request: TabSearchPopoverHideRequest) => Promise<boolean>
      showSplitWithTabMenu: (
        request: SplitWithTabMenuShowRequest,
      ) => Promise<SplitWithTabMenuShowResponse>
      hideSplitWithTabMenu: (request: SplitWithTabMenuHideRequest) => Promise<boolean>
      showSidebarOverlay: (request: SidebarOverlayShowRequest) => Promise<boolean>
      hideSidebarOverlay: (promptId: string) => Promise<boolean>
      onSidebarOverlayIntent: (
        callback: (event: SidebarOverlayIntentEvent) => void,
      ) => () => void
      showOmnibarOverlay: (
        request: OmnibarOverlayShowRequest,
      ) => Promise<OmnibarOverlayShowResponse>
      updateOmnibarOverlay: (request: OmnibarOverlayUpdateRequest) => Promise<boolean>
      hideOmnibarOverlay: (request: OmnibarOverlayHideRequest) => Promise<boolean>
      onOmnibarOverlayInput: (
        callback: (event: OmnibarOverlayInputEvent) => void,
      ) => () => void
      beginWindowDrag: (request: WindowDragBeginRequest) => Promise<boolean>
      onTabSearchHoverPreview: (
        callback: (event: TabSearchHoverPreviewEvent) => void,
      ) => () => void

      showTabHoverCard: (request: TabHoverCardShowRequest) => Promise<boolean>
      updateTabHoverCard: (request: TabHoverCardUpdateRequest) => Promise<boolean>
      hideTabHoverCard: (request: TabHoverCardHideRequest) => Promise<boolean>
      onTabHoverCardButton: (
        callback: (event: TabHoverCardButtonEvent) => void,
      ) => () => void
      onTabHoverCardHover: (
        callback: (event: TabHoverCardHoverEvent) => void,
      ) => () => void

      onOpenUrlInTab: (callback: (request: OpenUrlInTabRequest) => void) => () => void
      isTestBridgeEnabled: boolean

      downloads: {
        list: () => Promise<DownloadsListResponse>
        cancel: (id: string) => Promise<DownloadActionResponse>
        pause: (id: string) => Promise<DownloadActionResponse>
        resume: (id: string) => Promise<DownloadActionResponse>
        showInFolder: (id: string) => Promise<DownloadActionResponse>
        open: (id: string) => Promise<DownloadActionResponse>
        remove: (id: string) => Promise<DownloadActionResponse>
        clear: () => Promise<DownloadsClearResponse>
        getFileIcon: (id: string) => Promise<string | null>
        showNativePopover: (
          anchorX: number,
          anchorY: number,
          browserSurface?: DownloadsBrowserSurface,
        ) => Promise<DownloadsShowNativePopoverResponse>
        closeNativePopover: () => Promise<DownloadActionResponse>
        showWarning: (request: DownloadsShowWarningRequest) => Promise<DownloadsShowWarningResponse>
        isNativeAvailable: () => Promise<boolean>
        getTestActionLog: () => Promise<DownloadTestActionLogEntry[]>
        clearTestActionLog: () => Promise<void>
        onDownloadUpdated: (callback: (download: DownloadRecord) => void) => () => void
        onDownloadRemoved: (callback: (payload: { id: string }) => void) => () => void
        onDownloadEvent: (callback: (payload: DownloadsEventPayload) => void) => () => void
        onNativeCleared: (callback: () => void) => () => void
        onNativeViewAll: (callback: () => void) => () => void
        onNativePopoverClosed: (callback: () => void) => () => void
      }

      tooltip: {
        show: (request: NativeTooltipShowRequest) => Promise<boolean>
        hide: (request: NativeTooltipHideRequest) => Promise<boolean>
      }

      passwordSavePrompt: {
        show: (request: PasswordSavePromptShowRequest) => Promise<PasswordSavePromptDecision>
        hide: (request: PasswordSavePromptHideRequest) => Promise<boolean>
        isNativeAvailable: () => Promise<boolean>
      }

      browserHarnessCursor: {
        onMove: (
          callback: (event: BrowserHarnessCursorMoveEvent) => void,
        ) => () => void
        onHide: (
          callback: (event: BrowserHarnessCursorHideEvent) => void,
        ) => () => void
        ack: (payload: BrowserHarnessCursorAck) => void
        moveNative: (request: BrowserHarnessCursorNativeMoveRequest) => Promise<boolean>
        hideNative: (request: BrowserHarnessCursorNativeHideRequest) => Promise<boolean>
      }

      agentHarness: {
        createBrowserHarnessSession: (
          request?: AgentHarnessCreateSessionRequest,
        ) => Promise<AgentHarnessCreateSessionResponse>
        releaseBrowserHarnessSession: (
          request?: AgentHarnessReleaseSessionRequest,
        ) => Promise<AgentHarnessReleaseSessionResponse>
        notifyConversationDisposed: (event: {
          scopeId: string
          conversationId: string
          reason: 'closed' | 'deleted'
        }) => void
      }

      agentTabs: {
        onCommand: (
          handler: (command: AgentTabsCommand) => Promise<AgentTabsResponse> | AgentTabsResponse,
        ) => () => void
      }

      profiles: BrowserShellProfilesApi
      auth: {
        getSession: () => Promise<BrowserShellWorkOSAuthSession>
        signIn: (request?: BrowserShellWorkOSAuthSignInRequest) => Promise<BrowserShellWorkOSAuthActionResult>
        passwordSignIn: (request: BrowserShellWorkOSAuthPasswordRequest) => Promise<BrowserShellWorkOSAuthPasswordResult>
        passwordSignUp: (request: BrowserShellWorkOSAuthPasswordRequest) => Promise<BrowserShellWorkOSAuthPasswordResult>
        verifyEmail: (request: BrowserShellWorkOSAuthVerifyEmailRequest) => Promise<BrowserShellWorkOSAuthPasswordResult>
        signOut: () => Promise<BrowserShellWorkOSAuthActionResult>
        onChanged: (callback: (session: BrowserShellWorkOSAuthSession) => void) => () => void
      }
      isAgentHarnessEnabled: boolean
      getAgentAuthStatuses: () => Promise<BrowserShellAgentAuthStatuses>
      onAgentAuthChanged: (
        callback: (statuses: BrowserShellAgentAuthStatuses) => void,
      ) => () => void
      readClipboardText: () => Promise<string>
      writeClipboardText: (text: string) => Promise<boolean>
      saveTextFile: (request: BrowserShellSaveTextFileRequest) => Promise<BrowserShellSaveTextFileResponse>
      readTextFile: (request: BrowserShellReadTextFileRequest) => Promise<BrowserShellReadTextFileResponse>
      listWorkspaceFiles: (request: BrowserShellListWorkspaceFilesRequest) => Promise<BrowserShellListWorkspaceFilesResponse>
      loadChatHistory: (request: ChatHistoryLoadRequest) => Promise<BrowserShellPersistedChatSession>
      saveChatHistory: (request: ChatHistorySaveRequest) => Promise<void>
      upsertChatConversations: (
        request: ChatConversationsUpsertRequest,
      ) => Promise<ChatConversationsUpsertResponse>
      onOpenChatFromHistory: (
        callback: (request: ChatConversationOpenFromHistoryRequest) => void,
      ) => () => void
      generateChatTitle: (request: GenerateChatTitleRequest) => Promise<GenerateChatTitleResponse>

      chatTurnStart: (request: BrowserShellChatTurnStartRequest) => Promise<BrowserShellChatTurnStartResponse>
      chatTurnContinue: (request: BrowserShellChatTurnContinueRequest) => Promise<BrowserShellChatTurnContinueResponse>
      chatTurnResume: (request: BrowserShellChatTurnResumeRequest) => Promise<BrowserShellChatTurnResumeResponse>
      chatTurnSubscribe: (request: BrowserShellChatTurnSubscribeRequest) => Promise<BrowserShellChatTurnSubscribeResponse>
      chatTurnUnsubscribe: (request: BrowserShellChatTurnSubscribeRequest) => void
      chatTurnActiveForConversation: (request: BrowserShellChatTurnActiveForConversationRequest) => Promise<BrowserShellChatTurnActiveForConversationResponse>
      chatTurnHydrate: (request: BrowserShellChatTurnHydrateRequest) => Promise<BrowserShellChatTurnHydrateResponse>
      chatTurnResumeAdvice: (request: BrowserShellChatResumeAdviceRequest) => Promise<BrowserShellChatResumeAdviceResponse>
      chatResumeWarningDismiss: (request: BrowserShellChatResumeWarningDismissRequest) => Promise<BrowserShellChatResumeWarningDismissResponse>
      chatBackgroundTaskStop: (request: BrowserShellChatBackgroundTaskStopRequest) => Promise<BrowserShellChatBackgroundTaskStopResponse>
      getChatBlob: (request: BrowserShellChatBlobGetRequest) => Promise<BrowserShellChatBlobGetResponse>
      chatTurnCancel: (request: BrowserShellChatTurnCancelRequest) => void
      chatConversationCancel: (request: BrowserShellChatConversationCancelRequest) => void
      chatTurnSteer: (request: BrowserShellChatTurnSteerRequest) => Promise<BrowserShellChatTurnSteerResponse>
      chatPrewarm: (request: BrowserShellChatPrewarmRequest) => Promise<BrowserShellChatPrewarmResponse>
      pickAgentProjectDirectory: () => Promise<BrowserShellPickProjectDirectoryResponse>
      pickAgentFiles: () => Promise<BrowserShellPickFilesResponse>
      projectGit: {
        status: (request: ProjectGitStatusRequest) => Promise<ProjectGitStatusResponse>
        branchDiff: (request: ProjectGitBranchDiffRequest) => Promise<ProjectGitBranchDiffResponse>
        branchDiffEnumerate: (
          request: ProjectGitBranchDiffEnumerateRequest,
        ) => Promise<ProjectGitBranchDiffEnumerateResponse>
        branchDiffPathSummary: (
          request: ProjectGitBranchDiffPathSummaryRequest,
        ) => Promise<ProjectGitBranchDiffPathSummaryResponse>
        branchDiffFile: (
          request: ProjectGitBranchDiffFileRequest,
        ) => Promise<ProjectGitBranchDiffFileResponse>
        branchDiffFiles: (
          request: ProjectGitBranchDiffFilesRequest,
        ) => Promise<ProjectGitBranchDiffFilesResponse>
        turnDiffEnumerate: (
          request: ProjectGitTurnDiffEnumerateRequest,
        ) => Promise<ProjectGitTurnDiffEnumerateResponse>
        turnDiffFiles: (
          request: ProjectGitTurnDiffFilesRequest,
        ) => Promise<ProjectGitTurnDiffFilesResponse>
        openFile: (request: ProjectGitOpenFileRequest) => Promise<ProjectGitOpenFileResponse>
        watchChanges: (request: ProjectGitWatchChangesRequest) => Promise<ProjectGitWatchChangesResponse>
        unwatchChanges: (request: ProjectGitUnwatchChangesRequest) => Promise<ProjectGitUnwatchChangesResponse>
        reportHeightTrace?: (payload: Record<string, unknown>) => void
        onChanged: (callback: (payload: ProjectGitChangedEvent) => void) => () => void
        checkoutBranch: (request: ProjectGitCheckoutBranchRequest) => Promise<ProjectGitStatusResponse>
        createAndCheckoutBranch: (request: ProjectGitCheckoutBranchRequest) => Promise<ProjectGitStatusResponse>
        commitAndCheckoutBranch: (request: ProjectGitCommitAndCheckoutBranchRequest) => Promise<ProjectGitStatusResponse>
      }
      worktrees: {
        create: (request: BrowserShellCreateWorktreeRequest) => Promise<BrowserShellCreateWorktreeResponse>
        createWithDialog: (
          request: BrowserShellCreateWorktreeWithDialogRequest,
        ) => Promise<BrowserShellCreateWorktreeWithDialogResponse>
        list: () => Promise<BrowserShellListWorktreesResponse>
        rename: (request: BrowserShellRenameWorktreeRequest) => Promise<BrowserShellRenameWorktreeResponse>
        delete: (request: BrowserShellDeleteWorktreeRequest) => Promise<BrowserShellDeleteWorktreeResponse>
        deleteWithConfirmation: (
          request: BrowserShellDeleteWorktreeWithConfirmationRequest,
        ) => Promise<BrowserShellDeleteWorktreeWithConfirmationResponse>
      }
      recentWorkspaces: {
        list: () => Promise<BrowserShellRecentWorkspacesResponse>
        record: (request: BrowserShellRecordRecentWorkspaceRequest) => Promise<BrowserShellRecentWorkspacesResponse>
        remove: (request: BrowserShellRemoveRecentWorkspaceRequest) => Promise<BrowserShellRecentWorkspacesResponse>
        clear: () => Promise<BrowserShellRecentWorkspacesResponse>
        onChanged: (callback: (payload: BrowserShellRecentWorkspacesResponse) => void) => () => void
      }
      terminal: BrowserShellTerminalApi
      chatPermissionReply: (payload: BrowserShellPermissionReplyPayload) => void
      onChatAuthFallback: (
        callback: (payload: BrowserShellChatAuthFallbackPayload) => void,
      ) => () => void
      skills: {
        load: () => Promise<BrowserShellSkillsLoadResponse>
        get: (skillId: string) => Promise<BrowserShellSkillsGetResponse>
        onChanged: (callback: () => void) => () => void
      }
      onChatTurnEvents: (
        turnId: string,
        callback: (payload: BrowserShellChatTurnEventsPayload) => void,
      ) => () => void
      onChatTurnEnd: (
        turnId: string,
        callback: (payload: BrowserShellChatEndPayload) => void,
      ) => () => void
      onChatConversationTurnStarted: (
        conversationId: string,
        callback: (payload: import('@shared/chat/contracts').BrowserShellChatTurnStartedPayload) => void,
      ) => () => void
      onChatConversationTitleUpdated: (
        callback: (payload: BrowserShellChatConversationTitleUpdatedPayload) => void,
      ) => () => void

      contentFetch: {
        onExtractRequest: (
          handler: (
            request: import('@shared/content-fetch/tab-attachment-contracts').ExtractRequest,
          ) => Promise<import('@shared/content-fetch/tab-attachment-contracts').ExtractResponse>,
        ) => () => void
        prefetchHint: (
          payload: import('@shared/content-fetch/tab-attachment-contracts').PrefetchHintPayload,
        ) => void
        getSources: (
          request: import('@shared/content-fetch/tab-attachment-contracts').SourcesGetRequest,
        ) => Promise<import('@shared/content-fetch/tab-attachment-contracts').SourcesGetResponse>
      }
    }
    nativeAutocompletePopup: {
      closePopup: () => void
      onEvent: (callback: (event: NativeAutocompletePopupEvent) => void) => () => void
      showPopup: (options: NativeAutocompletePopupOptions) => void
      updatePopup: (options: NativeAutocompletePopupOptions) => void
    }
  }
  interface ElectronWebContentsObservedState {
    url?: string
    title?: string
    loading?: boolean
    loadProgress?: number
    canGoBack?: boolean
    canGoForward?: boolean
    devToolsOpened?: boolean
    ready?: boolean
    favicons?: readonly unknown[]
    favicon?: unknown
    browserTabId?: number
    openerTabId?: number
    browserWindowId?: number
    pinned?: boolean
    highlighted?: boolean
    groupId?: number
    frozen?: boolean
    discarded?: boolean
    needsAttention?: boolean
    autoDiscardable?: boolean
    boundToViewport?: boolean
    viewportVisible?: boolean
    pageVisible?: boolean
    lifecycleVisibility?: string
    audible?: boolean
    muted?: boolean
    mediaCapture?: unknown
    topEdgeColor?: string | null
    metadata?: unknown
  }
}
