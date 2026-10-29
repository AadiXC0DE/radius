export const PAGE_POPUP_OPEN_WINDOW_CHANNEL = 'browser-shell:page-popup:open-window'
export const PAGE_POPUP_OPEN_TEST_BROWSER_WINDOW_CHANNEL = 'browser-shell:page-popup:open-test-browser-window'

export interface BrowserShellPagePopupWindowFeatures {
  isPopup?: boolean
  width?: number
  height?: number
  x?: number
  y?: number
}

export interface BrowserShellOpenPagePopupWindowRequest {
  presentation?: 'page-popup' | 'browser-window'
  webContentsId: number
  sourceTabId?: number
  url?: string
  windowFeatures?: BrowserShellPagePopupWindowFeatures
}

export interface BrowserShellOpenPagePopupWindowResponse {
  opened: boolean
  windowId?: number
  error?: string
}

/** Use the page title once loaded; a website popup need not be a sign-in flow. */
export function pagePopupTitleForUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl)
    return parsed.hostname || 'New window'
  } catch {
    return 'New window'
  }
}
