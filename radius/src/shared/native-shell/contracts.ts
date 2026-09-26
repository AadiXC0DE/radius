import {
  NATIVE_BROWSER_SHELL_COMMAND_RESULT_CHANNEL,
  NATIVE_BROWSER_SHELL_BOOKMARK_BAR_COMMANDS,
  NATIVE_BROWSER_SHELL_CHAT_PANEL_COMMANDS,
  NATIVE_BROWSER_SHELL_PAGE_ZOOM_COMMANDS,
  NATIVE_BROWSER_SHELL_COMMAND_STATUSES,
  NATIVE_BROWSER_SHELL_DROP_POSITIONS,
  NATIVE_BROWSER_SHELL_GROUP_COMMANDS,
  NATIVE_BROWSER_SHELL_HIDE_CHANNEL,
  NATIVE_BROWSER_SHELL_INTENT_ACTIONS,
  NATIVE_BROWSER_SHELL_INTENT_ENVELOPE_FIELDS,
  NATIVE_BROWSER_SHELL_INTENT_EVENT,
  NATIVE_BROWSER_SHELL_INTENT_FIELDS,
  NATIVE_BROWSER_SHELL_NAVIGATION_CONTROLS_HEIGHT,
  NATIVE_BROWSER_SHELL_NAVIGATION_CONTROLS_WIDTH,
  NATIVE_BROWSER_SHELL_MODEL_FIELDS,
  NATIVE_BROWSER_SHELL_NULLABLE_INTENT_FIELDS,
  NATIVE_BROWSER_SHELL_OPTIONAL_INTENT_FIELDS,
  NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
  NATIVE_BROWSER_SHELL_SHOW_CHANNEL,
  NATIVE_BROWSER_SHELL_SIDEBAR_MINIMUM_WIDTH,
  NATIVE_BROWSER_SHELL_SIDEBAR_WIDTH,
  NATIVE_BROWSER_SHELL_TAB_COMMANDS,
  NATIVE_BROWSER_SHELL_UPDATE_CHANNEL,
  NATIVE_BROWSER_SHELL_VIEWPORT_DIAGNOSTICS_CHANNEL,
} from './protocol.generated'
import type { SplitWithTabMenuMutationAction } from '../split-with-tab/contracts'

export const NATIVE_BROWSER_SHELL_CONTENT_SURFACE_ATTACH_CHANNEL =
  'browser-shell:native-browser-shell:content-surface-attach'
export const NATIVE_BROWSER_SHELL_CONTENT_SURFACE_DETACH_CHANNEL =
  'browser-shell:native-browser-shell:content-surface-detach'
// Main/preload readiness receipt; not part of the AppKit wire protocol.
export const NATIVE_BROWSER_SHELL_VIEWPORTS_READY_EVENT =
  'native-browser-shell:viewports-ready'

export interface NativeBrowserShellViewportsReady {
  shellId: string
  nativeLayoutRevision: number
  activeTabId: number | null
  focusedCellId: string | null
  visibleWebContentsIds: readonly number[]
}

export interface NativeBrowserShellContentSurfaceRequest {
  shellId: string
  kind: 'sidechat'
  webContentsHandleId: number
}

export {
  NATIVE_BROWSER_SHELL_COMMAND_RESULT_CHANNEL,
  NATIVE_BROWSER_SHELL_BOOKMARK_BAR_COMMANDS,
  NATIVE_BROWSER_SHELL_CHAT_PANEL_COMMANDS,
  NATIVE_BROWSER_SHELL_PAGE_ZOOM_COMMANDS,
  NATIVE_BROWSER_SHELL_COMMAND_STATUSES,
  NATIVE_BROWSER_SHELL_DROP_POSITIONS,
  NATIVE_BROWSER_SHELL_GROUP_COMMANDS,
  NATIVE_BROWSER_SHELL_HIDE_CHANNEL,
  NATIVE_BROWSER_SHELL_INTENT_ACTIONS,
  NATIVE_BROWSER_SHELL_INTENT_ENVELOPE_FIELDS,
  NATIVE_BROWSER_SHELL_INTENT_EVENT,
  NATIVE_BROWSER_SHELL_INTENT_FIELDS,
  NATIVE_BROWSER_SHELL_NAVIGATION_CONTROLS_HEIGHT,
  NATIVE_BROWSER_SHELL_NAVIGATION_CONTROLS_WIDTH,
  NATIVE_BROWSER_SHELL_MODEL_FIELDS,
  NATIVE_BROWSER_SHELL_NULLABLE_INTENT_FIELDS,
  NATIVE_BROWSER_SHELL_OPTIONAL_INTENT_FIELDS,
  NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
  NATIVE_BROWSER_SHELL_SHOW_CHANNEL,
  NATIVE_BROWSER_SHELL_SIDEBAR_MINIMUM_WIDTH,
  NATIVE_BROWSER_SHELL_SIDEBAR_WIDTH,
  NATIVE_BROWSER_SHELL_TAB_COMMANDS,
  NATIVE_BROWSER_SHELL_UPDATE_CHANNEL,
  NATIVE_BROWSER_SHELL_VIEWPORT_DIAGNOSTICS_CHANNEL,
}
export interface NativeBrowserShellTab {
  tabId: number
  title: string
  url: string
  active: boolean
  pinned: boolean
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  audible: boolean
  muted: boolean
  favicons: string[]
  faviconStatus?: 'streaming' | 'done'
}

export interface NativeBrowserShellTabGroup {
  id: string
  name: string
  tabIds: number[]
  collapsed: boolean
  color?: string
  pinned: boolean
  kind?: string
  managed: boolean
  projectId?: string
  workspaceKind?: string
  emptyGroupOrderIndex?: number
}

export interface NativeBrowserShellTabSection {
  id: string
  title: string
  groupIds: string[]
  rootPath: string
  collapsed: boolean
}

export type NativeBrowserShellTabSlotNode =
  | { kind: 'leaf'; id: string; tabId: number }
  | {
      kind: 'split'
      id: string
      axis: 'horizontal' | 'vertical'
      children: NativeBrowserShellTabSlotNode[]
      sizes?: number[]
    }

export interface NativeBrowserShellTabLayout {
  slots: Array<{ id: string; root: NativeBrowserShellTabSlotNode }>
  activeSlotId: string | null
  focusedCellId: string | null
}

export interface NativeBrowserShellPaneToolbarLayout {
  layoutRevision: number
  enabled: boolean
  targetWebContentsId: number | null
  bookmarksVisible: boolean
  extensionToolbarVisible: boolean
  extensionActions?: NativeBrowserShellExtensionAction[]
  terminalActionVisible: boolean
  terminalActionEnabled: boolean
  diffActionVisible: boolean
  diffActionEnabled: boolean
  pwaInstallActionVisible: boolean
  pwaInstallActionEnabled: boolean
  pwaInstallAppName: string | null
  chatActionVisible: boolean
  bookmarkActionVisible: boolean
  bookmarkActionEnabled: boolean
  bookmarkActionBookmarked: boolean
  permissionPromptHost: string | null
  permissionPromptId: string | null
  permissionPromptKind: string | null
  siteMenuVisible: boolean
  siteActionEnabled: boolean
  siteActionMenuOpen: boolean
  siteActionPrivateBrowsing: boolean
}

export type NativeBrowserShellSinglePaneLayout = NativeBrowserShellPaneToolbarLayout

export interface NativeBrowserShellSplitPaneToolbar {
  presentationRevision: number
  cellId: string
  tabId: number
  bookmarksVisible: boolean
  viewportHostingEligible: boolean
  addressBarPresentation: NativeBrowserShellAddressBarPresentation
  extensionToolbarVisible: boolean
  extensionActions: NativeBrowserShellExtensionAction[]
  terminalActionVisible: boolean
  terminalActionEnabled: boolean
  diffActionVisible: boolean
  diffActionEnabled: boolean
  pwaInstallActionVisible: boolean
  pwaInstallActionEnabled: boolean
  pwaInstallAppName: string | null
  chatActionVisible: boolean
  chatActionEnabled: boolean
  bookmarkActionVisible: boolean
  bookmarkActionEnabled: boolean
  bookmarkActionBookmarked: boolean
  permissionPromptHost: string | null
  permissionPromptId: string | null
  permissionPromptKind: string | null
  siteMenuVisible: boolean
  siteActionEnabled: boolean
  siteActionMenuOpen: boolean
  siteActionPrivateBrowsing: boolean
  splitActionVisible: boolean
  splitActionEnabled: boolean
  closeSplitVisible: boolean
  closeSplitEnabled: boolean
  trailingExtensionActionCount: number
  trailingTerminalActionVisible: boolean
  trailingDiffActionVisible: boolean
  trailingChatActionOccupied: boolean
  trailingCloseSplitVisible: boolean
}

/** @deprecated Temporary focused-only compatibility projection. */
export type NativeBrowserShellFocusedSplitPaneToolbar = NativeBrowserShellSplitPaneToolbar

export interface NativeBrowserShellExtensionAction {
  extensionId: string
  extensionName: string
  title: string
  enabled: boolean
  toolbarOrder: number
  badgeText: string
  badgeBackgroundColor: [number, number, number, number]
  badgeTextColor: [number, number, number, number]
  hasPopup: boolean
  popupOpen: boolean
  iconUrl: string
}

export interface NativeBrowserShellAddressBarPresentation {
  tabId: number | null
  url: string
  displayTitle: string | null
  displaySubtitle: string | null
  displayPathLabel: string | null
  displayPathLabelTrailingSlash: boolean
  loading: boolean
  loadProgress: number
  zoomPercent: number | null
  zoomSequence: number | null
  zoomCommand: NativeBrowserShellPageZoomCommand | null
  zoomOccurredAtMs: number | null
}

export interface NativeBrowserShellDownloadsPresentation {
  visible: boolean
  showProgress: boolean
  progress: number
  progressCompletionMs: number
  shimmering: boolean
}

export type NativeBrowserShellBookmarkBarItem = {
  type: 'bookmark' | 'folder'
  id: string
  title: string
  url: string | null
  faviconUrl: string | null
  children: NativeBrowserShellBookmarkBarItem[]
}

export interface NativeBrowserShellBookmarkBarPresentation {
  revision: number
  visibility: 'always' | 'newtab' | 'never'
  items: NativeBrowserShellBookmarkBarItem[]
}

export type NativeBrowserShellChatPanelMode = 'closed' | 'docked' | 'fullscreen'

export interface NativeBrowserShellChatPanelPresentation {
  mode: NativeBrowserShellChatPanelMode
  surfaceId: string | null
  browserViewId: string | null
  conversationId: string | null
}

export interface NativeBrowserShellState {
  protocolVersion: typeof NATIVE_BROWSER_SHELL_PROTOCOL_VERSION
  revision: number
  nativeRevision: number
  nativeLayoutRevision: number
  shellId: string
  profileName: string
  accentColor: string
  dark: boolean
  sidebarCollapsed: boolean
  activeTabId: number | null
  sidebarWidth: number
  sidebarMinimumWidth: number
  contentFullscreen: boolean
  contentFullscreenWebContentsId: number | null
  browserContentHidden: boolean
  chatPanel: NativeBrowserShellChatPanelPresentation
  singlePaneLayout: NativeBrowserShellSinglePaneLayout
  splitPaneToolbars: NativeBrowserShellSplitPaneToolbar[]
  addressBarPresentation: NativeBrowserShellAddressBarPresentation
  nativeSplitControlEnabled: boolean
  projectsCollapsed: boolean
  downloadsPresentation: NativeBrowserShellDownloadsPresentation
  bookmarkBar: NativeBrowserShellBookmarkBarPresentation
  tabs: NativeBrowserShellTab[]
  tabGroups: NativeBrowserShellTabGroup[]
  tabSections: NativeBrowserShellTabSection[]
  splitLayout: NativeBrowserShellTabLayout
}

export type NativeBrowserShellTabCommand = typeof NATIVE_BROWSER_SHELL_TAB_COMMANDS[number]
export type NativeBrowserShellGroupCommand = typeof NATIVE_BROWSER_SHELL_GROUP_COMMANDS[number]
export type NativeBrowserShellBookmarkBarCommand =
  typeof NATIVE_BROWSER_SHELL_BOOKMARK_BAR_COMMANDS[number]
export type NativeBrowserShellPageZoomCommand =
  typeof NATIVE_BROWSER_SHELL_PAGE_ZOOM_COMMANDS[number]
export type NativeBrowserShellDropPosition = typeof NATIVE_BROWSER_SHELL_DROP_POSITIONS[number]
export type NativeBrowserShellIntentAction = typeof NATIVE_BROWSER_SHELL_INTENT_ACTIONS[number]
export type NativeBrowserShellCommandStatus = typeof NATIVE_BROWSER_SHELL_COMMAND_STATUSES[number]

export interface NativeBrowserShellCommandResult {
  protocolVersion: typeof NATIVE_BROWSER_SHELL_PROTOCOL_VERSION
  shellId: string
  commandId: string
  sourceRevision: number
  sourceNativeRevision: number
  sourceNativeLayoutRevision: number
  status: NativeBrowserShellCommandStatus
  acceptedRevision: number | null
  acceptedLayoutRevision: number | null
  message: string | null
}

export type NativeBrowserShellIntentEnvelope = {
  protocolVersion: typeof NATIVE_BROWSER_SHELL_PROTOCOL_VERSION
  commandId: string
  sourceRevision: number
  sourceNativeRevision: number
  sourceNativeLayoutRevision: number
  shellId: string
}

export type NativeBrowserShellRect = {
  x: number
  y: number
  width: number
  height: number
}

export type NativeBrowserShellAnchorRect = NativeBrowserShellRect

export type NativeBrowserShellTearOutTargetSlot = {
  tabId: number
  tabIds: number[]
  rect: NativeBrowserShellRect
}

/** Window-content-local AppKit geometry used by main for tear-out hit testing. */
export type NativeBrowserShellTearOutTargetLayout = {
  orientation: 'vertical'
  tabBarRect: NativeBrowserShellRect
  slots: NativeBrowserShellTearOutTargetSlot[]
}

export interface NativeBrowserShellSplitViewportGeometry {
  cellId: string
  tabId: number
  targetWebContentsId: number
  viewportRect: NativeBrowserShellRect
}

export interface NativeBrowserShellGeometry {
  protocolVersion: typeof NATIVE_BROWSER_SHELL_PROTOCOL_VERSION
  shellId: string
  layoutRevision: number
  nativeLayoutRevision: number
  sequence: number
  enabled: boolean
  targetWebContentsId: number | null
  windowContentBounds: NativeBrowserShellRect
  mainRendererFrame: NativeBrowserShellRect
  sidebarFrame: NativeBrowserShellRect | null
  browserCardFrame: NativeBrowserShellRect | null
  chatPanelFrame: NativeBrowserShellRect | null
  chatResizeHandleFrame: NativeBrowserShellRect | null
  toolbarFrame: NativeBrowserShellRect | null
  addressBarFrame: NativeBrowserShellRect | null
  omniboxActivationFrame: NativeBrowserShellRect | null
  splitControlFrame: NativeBrowserShellRect | null
  tearOutTargetLayout: NativeBrowserShellTearOutTargetLayout | null
  bookmarksFrame: NativeBrowserShellRect | null
  viewportRect: NativeBrowserShellRect | null
  splitViewports: NativeBrowserShellSplitViewportGeometry[]
  viewportVisibilityAuthoritative: boolean
  managedViewportTargetWebContentsIds: number[]
  visibleViewportTargetWebContentsIds: number[]
}

export interface NativeBrowserShellViewportDiagnostics {
  geometry: NativeBrowserShellGeometry | null
  mainRendererBounds: NativeBrowserShellRect | null
  viewportOwner: 'browser-window' | 'renderer-element' | 'none' | null
  hostViewportRectOverrideActive: boolean
  hostViewportRectOverride: NativeBrowserShellRect | null
  hostViewportVisibilityOverrideActive: boolean
  hostViewportVisibilityOverride: boolean | null
  rendererViewportRect: NativeBrowserShellRect | null
  viewportVisible: boolean | null
  viewportRect: NativeBrowserShellRect | null
  guestNativeBoundsInWindow: NativeBrowserShellRect | null
}

export type NativeBrowserShellPoint = {
  x: number
  y: number
}

export type NativeBrowserShellTabTearOutPhase = 'begin' | 'update' | 'commit' | 'cancel'
export type NativeBrowserShellSplitResizePhase = 'begin' | 'update' | 'commit' | 'cancel'
export type NativeBrowserShellChatPanelCommand =
  (typeof NATIVE_BROWSER_SHELL_CHAT_PANEL_COMMANDS)[number]

export type NativeBrowserShellIntent = NativeBrowserShellIntentEnvelope & (
  | { action: 'activate-tab' | 'close-tab'; tabId: number }
  | { action: 'focus-split-cell'; tabId: number; cellId: string }
  | { action: 'close-split-cell'; tabId: number; cellId: string }
  | {
      action: 'open-split-menu'
      tabId: number
      cellId: string | null
      anchorRect: NativeBrowserShellAnchorRect
    }
  | {
      action: 'split-menu-command'
      tabId: number
      cellId: string | null
      command: SplitWithTabMenuMutationAction
      targetTabId: number | null
    }
  | {
      action: 'open-bookmark-editor'
      tabId: number
      cellId: string | null
      anchorRect: NativeBrowserShellAnchorRect
    }
  | {
      action: 'open-bookmark-bar-item'
      tabId: number
      cellId: string | null
      bookmarkId: string
    }
  | {
      action: 'bookmark-bar-command'
      tabId: number
      cellId: string | null
      bookmarkId: string | null
      command: NativeBrowserShellBookmarkBarCommand
      value?: string
    }
  | {
      action: 'open-permission-prompt'
      tabId: number
      cellId: string | null
      promptId: string
      anchorRect: NativeBrowserShellAnchorRect
    }
  | {
      action: 'open-site-menu'
      tabId: number
      cellId: string | null
      anchorRect: NativeBrowserShellAnchorRect
    }
  | {
      action: 'install-pwa'
      tabId: number
      cellId: string | null
    }
  | {
      action: 'execute-extension-action'
      tabId: number
      cellId: string | null
      extensionId: string
      anchorRect: NativeBrowserShellAnchorRect
    }
  | {
      action: 'open-extension-action-context-menu'
      tabId: number
      cellId: string | null
      extensionId: string
      anchorRect: NativeBrowserShellAnchorRect
      point: NativeBrowserShellPoint
    }
  | { action: 'toggle-terminal'; tabId: number; cellId: string | null; focusIfOpen?: boolean }
  | { action: 'open-project-git-diff'; tabId: number; cellId: string | null }
  | { action: 'open-chat-panel'; tabId: number; cellId: string | null }
  | {
      action: 'chat-panel-command'
      command: NativeBrowserShellChatPanelCommand
      surfaceId: string
      browserViewId: string
      conversationId: string
    }
  | { action: 'hover-tab'; tabId: number; anchorRect: NativeBrowserShellAnchorRect }
  | { action: 'leave-tab'; tabId: number }
  | {
      action: 'open-tab-context-menu'
      tabId: number
      groupId: string | null
      anchorRect: NativeBrowserShellAnchorRect
      point: NativeBrowserShellPoint
    }
  | {
      action: 'open-group-context-menu'
      groupId: string
      anchorRect: NativeBrowserShellAnchorRect
      point: NativeBrowserShellPoint
    }
  | {
      action: 'open-section-context-menu'
      sectionId: string
      collapsed: boolean
      anchorRect: NativeBrowserShellAnchorRect
      point: NativeBrowserShellPoint
    }
  | {
      action:
        | 'navigate-back'
        | 'navigate-forward'
        | 'reload-active-tab'
        | 'focus-address'
        | 'open-extensions'
      tabId: number
    }
  | { action: 'new-tab' | 'add-project' | 'clear-tabs' }
  | { action: 'set-sidebar-collapsed'; collapsed: boolean }
  | {
      action: 'open-profile-menu' | 'open-tab-search' | 'open-downloads'
      anchorRect: NativeBrowserShellAnchorRect
    }
  | { action: 'new-worktree-in-section'; sectionId: string }
  | { action: 'resize-sidebar'; width: number }
  | {
      action: 'resize-split'
      sessionId: string
      sequence: number
      phase: NativeBrowserShellSplitResizePhase
      splitId: string
      beforeIndex: number
      sizes: number[]
    }
  | {
      action: 'tab-command'
      tabId: number
      command: NativeBrowserShellTabCommand
      value?: string
    }
  | {
      action: 'group-command'
      groupId: string
      command: NativeBrowserShellGroupCommand
      value?: string
    }
  | {
      action: 'tab-tear-out'
      operationId: string
      tabId: number
      sequence: number
      phase: NativeBrowserShellTabTearOutPhase
      pointer: NativeBrowserShellPoint
      tabRect: NativeBrowserShellRect
    }
  | {
      action: 'reorder-tab'
      tabId: number
      tabIds: number[]
      targetTabId: number
      targetGroupId: string | null
      targetGroupTabIndex: number | null
      targetPinned: boolean
      targetPinnedIndex: number | null
      targetPosition: NativeBrowserShellDropPosition
      index: number
    }
  | {
      action: 'reorder-group'
      groupId: string
      index: number
      targetPinned: boolean
      targetSectionIndex: number
    }
)

type NativeBrowserShellIntentActionCoverage =
  Exclude<NativeBrowserShellIntentAction, NativeBrowserShellIntent['action']> extends never
    ? Exclude<NativeBrowserShellIntent['action'], NativeBrowserShellIntentAction> extends never
      ? true
      : never
    : never

export const NATIVE_BROWSER_SHELL_INTENT_TYPES_MATCH_SCHEMA:
  NativeBrowserShellIntentActionCoverage = true
