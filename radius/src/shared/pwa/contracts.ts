import type { BrowserShellBrowserSurface } from '@shared/browser-surfaces/contracts'
import type { BrowserShellPagePopupWindowFeatures } from '@shared/tabs/page-popup'

export const PWA_OPEN_APP_WINDOW_CHANNEL = 'browser-shell:pwa:open-app-window'
export const PWA_GET_WINDOW_CONTEXT_CHANNEL = 'browser-shell:pwa:get-window-context'
export const PWA_CONFIRM_OPEN_APP_WINDOW_CHANNEL = 'browser-shell:pwa:confirm-open-app-window'
export const PWA_CONFIRM_INSTALL_CHANNEL = 'browser-shell:pwa:confirm-install'

export type PwaOpenAppWindowRequest = {
  appId: string
  backgroundColor?: string
  manifestId?: string
  name?: string
  profileId?: string
  scope?: string
  themeColor?: string
  url: string
}

export type PwaOpenAppWindowResponse = {
  opened: boolean
  windowId?: number
}

export type PwaConfirmOpenAppWindowRequest = PwaOpenAppWindowRequest & {
  browserSurface?: BrowserShellBrowserSurface
}

export type PwaConfirmOpenAppWindowResponse = {
  openIn: 'pwa' | 'tab'
}

export type PwaConfirmInstallRequest = {
  browserSurface?: BrowserShellBrowserSurface
  manifestId?: string
  name?: string
  scope?: string
  serviceWorker?: PwaServiceWorkerCapability
  startUrl?: string
  url: string
}

export type PwaConfirmInstallResponse = {
  install: boolean
  openAfterInstall: boolean
}

export type PwaServiceWorkerCapability = {
  fetchHandler: boolean
  registered: boolean
  status: 'none' | 'no-fetch-handler' | 'fetch-handler'
}

export type PwaWindowContext =
  | {
      appId: string
      backgroundColor?: string
      manifestId?: string
      mode: 'pwa'
      name?: string
      scope?: string
      themeColor?: string
      url: string
    }
  | {
      completionTarget?: string
      mode: 'page-popup'
      openerTabId?: number
      openerWindowId?: number
      title: string
      url: string
      windowFeatures?: BrowserShellPagePopupWindowFeatures
    }
  | {
      mode: 'browser'
    }
