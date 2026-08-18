export type BrowserShellBrowserSurfaceType =
  | 'http-auth-dialog'
  | 'bluetooth-device-chooser'
  | 'client-certificate-chooser'
  | 'download-dangerous-warning'
  | 'download-insecure-warning'
  | 'download-mixed-content-warning'
  | 'downloads-popover'
  | 'external-protocol-dialog'
  | 'extension-action-popup'
  | 'file-directory-dialog'
  | 'file-open-dialog'
  | 'file-save-dialog'
  | 'file-system-access-permission'
  | 'hid-device-chooser'
  | 'https-only-mode-interstitial'
  | 'insecure-form-interstitial'
  | 'javascript-alert-dialog'
  | 'javascript-beforeunload-dialog'
  | 'javascript-confirm-dialog'
  | 'javascript-prompt-dialog'
  | 'lookalike-url-interstitial'
  | 'malicious-site-interstitial'
  | 'page-info'
  | 'permission-prompt'
  | 'print-preview'
  | 'protocol-handler-picker'
  | 'captive-portal-interstitial'
  | 'proxy-auth-dialog'
  | 'pwa-install-prompt'
  | 'pwa-launch-prompt'
  | 'repost-form-warning'
  | 'serial-port-chooser'
  | 'side-panel'
  | 'ssl-error-interstitial'
  | 'tab-search'
  | 'translation-offer-bubble'
  | 'usb-device-chooser'

export type BrowserShellBrowserSurfaceFocusMode = 'dialog' | 'panel' | 'popover' | 'side-panel'

export type BrowserShellBrowserSurfaceAnchorHint =
  | 'auth-chip'
  | 'chooser-chip'
  | 'downloads-button'
  | 'external-protocol'
  | 'file-picker'
  | 'javascript-dialog'
  | 'permission-chip'
  | 'print-button'
  | 'protocol-handler'
  | 'pwa-install-button'
  | 'pwa-launch-chip'
  | 'reload-button'
  | 'security-chip'
  | 'side-panel-button'
  | 'site-info-button'
  | 'tab-search-button'
  | 'translate-button'

export interface BrowserShellBrowserSurface {
  type: BrowserShellBrowserSurfaceType
  url?: string
  permissionKind?: string
  ownerTabId?: number
  ownerWindowId?: number
  anchorHint?: BrowserShellBrowserSurfaceAnchorHint
  defaultWidth?: number
  defaultHeight?: number
  minWidth?: number
  minHeight?: number
  maxWidth?: number
  maxHeight?: number
  focusMode?: BrowserShellBrowserSurfaceFocusMode
  closeOnBlur?: boolean
  closeOnEscape?: boolean
}
