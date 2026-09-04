import type { BrowserShellBrowserSurface } from '@shared/browser-surfaces/contracts'

export const JAVASCRIPT_DIALOG_SHOW_CHANNEL = 'browser-shell:dialogs:javascript:show'
export const JAVASCRIPT_DIALOG_UPDATE_BOUNDS_CHANNEL =
  'browser-shell:dialogs:javascript:update-bounds'

export type BrowserShellJavaScriptDialogKind =
  | 'alert'
  | 'confirm'
  | 'prompt'
  | 'beforeunload'

export type JavaScriptDialogBrowserSurface = BrowserShellBrowserSurface & {
  type:
    | 'javascript-alert-dialog'
    | 'javascript-confirm-dialog'
    | 'javascript-prompt-dialog'
    | 'javascript-beforeunload-dialog'
  anchorHint?: 'javascript-dialog'
  focusMode?: 'dialog'
}

export interface BrowserShellPageViewportBounds {
  x: number
  y: number
  width: number
  height: number
}

export type BrowserShellDialogPresentationScope = 'page' | 'window'

export interface BrowserShellJavaScriptDialogRequest {
  dialogId?: string
  kind: BrowserShellJavaScriptDialogKind
  origin: string
  browserSurface?: JavaScriptDialogBrowserSurface
  message?: string
  defaultValue?: string
  isReload?: boolean
  presentationScope?: BrowserShellDialogPresentationScope
  pageViewportBounds?: BrowserShellPageViewportBounds
}

export interface BrowserShellJavaScriptDialogBoundsUpdate {
  dialogId: string
  pageViewportBounds?: BrowserShellPageViewportBounds
  visible: boolean
}

export type BrowserShellJavaScriptDialogResponse =
  | { action: 'cancel' }
  | { action: 'accept'; value?: string }
