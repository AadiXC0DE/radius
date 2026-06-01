import type { BrowserShellBrowserSurface } from '@shared/browser-surfaces/contracts'

export const JAVASCRIPT_DIALOG_SHOW_CHANNEL = 'browser-shell:dialogs:javascript:show'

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

export interface BrowserShellJavaScriptDialogRequest {
  kind: BrowserShellJavaScriptDialogKind
  origin: string
  browserSurface?: JavaScriptDialogBrowserSurface
  message?: string
  defaultValue?: string
  isReload?: boolean
}

export type BrowserShellJavaScriptDialogResponse =
  | { action: 'cancel' }
  | { action: 'accept'; value?: string }
