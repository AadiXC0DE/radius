import type { BrowserShellBrowserSurface } from '@shared/browser-surfaces/contracts'

export const EXTENSION_ACTIONS_LIST_CHANNEL = 'browser-shell:extensions:actions:list'
export const EXTENSION_ACTIONS_EXECUTE_CHANNEL = 'browser-shell:extensions:actions:execute'
export const EXTENSION_ACTIONS_SHOW_POPUP_CHANNEL = 'browser-shell:extensions:actions:show-popup'
export const EXTENSION_ACTIONS_HIDE_POPUP_CHANNEL = 'browser-shell:extensions:actions:hide-popup'
export const EXTENSION_ACTIONS_INSPECT_POPUP_CHANNEL = 'browser-shell:extensions:actions:inspect-popup'
export const EXTENSION_ACTIONS_SHOW_CONTEXT_MENU_CHANNEL =
  'browser-shell:extensions:actions:show-context-menu'
export const EXTENSION_ACTIONS_CHANGED_EVENT = 'browser-shell:extensions:actions:changed'
export const EXTENSION_ACTIONS_POPUP_CLOSED_EVENT = 'browser-shell:extensions:actions:popup-closed'

export type BrowserShellExtensionActionType = 'action' | 'browserAction' | 'pageAction'

export type BrowserShellExtensionActionInvocationKind = 'clicked' | 'popup'

export interface BrowserShellExtensionActionPopupSurface extends BrowserShellBrowserSurface {
  type: 'extension-action-popup'
  url: string
  defaultWidth: number
  defaultHeight: number
  minWidth: number
  minHeight: number
  maxWidth: number
  maxHeight: number
  focusMode: 'panel'
  closeOnBlur: boolean
  closeOnEscape: boolean
}

export interface BrowserShellExtensionActionMetadata {
  extensionId: string
  extensionName: string
  type: BrowserShellExtensionActionType
  title: string
  enabled: boolean
  visible: boolean
  badgeText: string
  badgeBackgroundColor: [number, number, number, number]
  badgeTextColor: [number, number, number, number]
  hasPopup: boolean
  popupUrl: string
  popupSurface?: BrowserShellExtensionActionPopupSurface
  tabId?: number
  windowId?: number
  iconUrl?: string
}

export interface BrowserShellExtensionActionListRequest {
  tabId?: number | null
}

export interface BrowserShellExtensionActionListResponse {
  supported: boolean
  actions: BrowserShellExtensionActionMetadata[]
  error?: string
}

export interface BrowserShellExtensionActionExecuteRequest {
  extensionId: string
  tabId?: number | null
}

export interface BrowserShellExtensionActionInvocation {
  extensionId: string
  extensionName: string
  type: BrowserShellExtensionActionType
  action: BrowserShellExtensionActionInvocationKind
  tabId: number
  windowId: number
  popupUrl?: string
  popupSurface?: BrowserShellExtensionActionPopupSurface
}

export interface BrowserShellExtensionActionExecuteResponse {
  success: boolean
  result?: BrowserShellExtensionActionInvocation
  error?: string
}

export interface BrowserShellExtensionActionPopupAnchorRect {
  x: number
  y: number
  width: number
  height: number
}

export interface BrowserShellExtensionActionShowPopupRequest {
  extensionId: string
  extensionName: string
  type: BrowserShellExtensionActionType
  tabId: number
  windowId: number
  popupUrl: string
  popupSurface?: BrowserShellExtensionActionPopupSurface | null
  anchorRect: BrowserShellExtensionActionPopupAnchorRect
  width?: number | null
  height?: number | null
}

export interface BrowserShellExtensionActionShowPopupResponse {
  success: boolean
  error?: string
}

export interface BrowserShellExtensionActionHidePopupRequest {
  extensionId?: string | null
}

export interface BrowserShellExtensionActionInspectPopupRequest {
  extensionId?: string | null
}

export interface BrowserShellExtensionActionInspectPopupResponse {
  success: boolean
  error?: string
}

export type BrowserShellExtensionActionContextMenuAction =
  | 'remove'
  | 'manage'
  | 'view-web-permissions'
  | 'inspect-popup'

export interface BrowserShellExtensionActionContextMenuShowRequest {
  extensionId: string
  extensionName: string
  screenX: number
  screenY: number
  canInspectPopup?: boolean
  canReadSiteData?: boolean
}

export interface BrowserShellExtensionActionContextMenuShowResponse {
  action: BrowserShellExtensionActionContextMenuAction | null
}

export type BrowserShellExtensionActionPopupClosedReason =
  | 'action-updated'
  | 'blur'
  | 'dismissed'
  | 'extension-unloaded'
  | 'load-failed'
  | 'owner-window-closed'
  | 'replaced'

export interface BrowserShellExtensionActionPopupClosedEvent {
  extensionId?: string
  extensionName?: string
  popupUrl?: string
  reason: BrowserShellExtensionActionPopupClosedReason
}

export type BrowserShellExtensionActionsChangedReason =
  | 'action-updated'
  | 'extension-loaded'
  | 'extension-ready'
  | 'extension-unloaded'

export interface BrowserShellExtensionActionsChangedEvent {
  reason: BrowserShellExtensionActionsChangedReason
  profileId?: string
  extensionId?: string
  extensionName?: string
  action?: BrowserShellExtensionActionMetadata
}
