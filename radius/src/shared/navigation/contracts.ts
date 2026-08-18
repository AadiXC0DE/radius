import type { BrowserShellBrowserSurface } from '@shared/browser-surfaces/contracts'

export const REPOST_FORM_DIALOG_SHOW_CHANNEL = 'browser-shell:navigation:repost-form:show'
export const EXTERNAL_PROTOCOL_DIALOG_SHOW_CHANNEL = 'browser-shell:navigation:external-protocol:show'
export const PROTOCOL_HANDLER_PICKER_DIALOG_SHOW_CHANNEL = 'browser-shell:navigation:protocol-handler-picker:show'
export const NAVIGATION_HISTORY_MENU_SHOW_CHANNEL = 'browser-shell:navigation:history-menu:show'

export type ExternalProtocolBrowserSurface = BrowserShellBrowserSurface & {
  type: 'external-protocol-dialog'
  permissionKind?: 'external-protocol'
  anchorHint?: 'external-protocol'
  focusMode?: 'dialog'
}

export interface ExternalProtocolDialogRequest {
  origin: string
  url: string
  scheme: string
  initiatingOrigin: string
  browserSurface?: ExternalProtocolBrowserSurface
}

export type ExternalProtocolDialogResponse =
  | { action: 'cancel' }
  | { action: 'open'; rememberChoice?: boolean }

export type ProtocolHandlerPickerBrowserSurface = BrowserShellBrowserSurface & {
  type: 'protocol-handler-picker'
  permissionKind?: 'protocol-handler'
  anchorHint?: 'protocol-handler'
  focusMode?: 'dialog'
}

export interface ProtocolHandlerPickerEntry {
  protocol: string
  url: string
  isDefault: boolean
}

export interface ProtocolHandlerPickerDialogRequest {
  origin: string
  url: string
  handlers: ProtocolHandlerPickerEntry[]
  browserSurface?: ProtocolHandlerPickerBrowserSurface
}

export type ProtocolHandlerPickerDialogResponse =
  | { action: 'cancel' }
  | { action: 'select'; handlerIndex: number }

export type RepostFormBrowserSurface = BrowserShellBrowserSurface & {
  type: 'repost-form-warning'
  permissionKind?: 'repost-form'
  anchorHint?: 'reload-button'
  focusMode?: 'dialog'
}

export interface RepostFormDialogRequest {
  origin: string
  url: string
  method: 'POST'
  browserSurface?: RepostFormBrowserSurface
}

export type RepostFormDialogResponse =
  | { action: 'cancel' }
  | { action: 'repost' }

export type NavigationHistoryDirection = 'back' | 'forward'

export interface NavigationHistoryMenuEntry {
  index: number
  title: string
  url: string
  faviconUrl?: string | null
}

export interface NavigationHistoryMenuShowRequest {
  direction: NavigationHistoryDirection
  entries: NavigationHistoryMenuEntry[]
  /**
   * Anchor point in screen coordinates (Electron coords, origin top-left).
   * The main process converts to window-local coords for Menu.popup.
   */
  screenX: number
  screenY: number
}

export interface NavigationHistoryMenuShowResponse {
  index: number | null
  action?: 'show-full-history'
}
