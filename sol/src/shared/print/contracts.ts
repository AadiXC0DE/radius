import type { BrowserShellBrowserSurface } from '@shared/browser-surfaces/contracts'

export const PRINT_TAB_CHANNEL = 'browser-shell:print:tab'
export const PRINT_TAB_TO_PDF_CHANNEL = 'browser-shell:print:tab-to-pdf'
export const PRINT_PREVIEW_SHOW_SURFACE_CHANNEL = 'browser-shell:print-preview:show-surface'
export const PRINT_PREVIEW_CLOSE_SURFACE_CHANNEL = 'browser-shell:print-preview:close-surface'

export type BrowserShellPrintTabRequest = {
  tabId: number
  silent?: boolean
  printBackground?: boolean
}

export type BrowserShellPrintTabResponse = {
  ok: boolean
  error?: string
}

export type BrowserShellPrintTabToPdfRequest = {
  tabId: number
  defaultPath?: string
  printBackground?: boolean
}

export type BrowserShellPrintTabToPdfResponse = {
  ok: boolean
  canceled?: boolean
  filePath?: string
  error?: string
}

export interface PrintPreviewBrowserSurface extends BrowserShellBrowserSurface {
  type: 'print-preview'
  url: 'chrome://print/'
  anchorHint: 'print-button'
  focusMode: 'dialog'
  closeOnBlur: false
  closeOnEscape: true
}

export interface PrintPreviewShowSurfaceRequest {
  previewWebContentsId: number
  previewBrowserTabId?: number | null
  ownerTabId?: number | null
  browserSurface?: Partial<PrintPreviewBrowserSurface> | null
}

export interface PrintPreviewShowSurfaceResponse {
  success: boolean
  browserSurface?: PrintPreviewBrowserSurface
  error?: string
}

export interface PrintPreviewCloseSurfaceRequest {
  previewWebContentsId?: number | null
  previewBrowserTabId?: number | null
}
