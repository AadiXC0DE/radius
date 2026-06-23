import type { BrowserShellBrowserSurface } from '@shared/browser-surfaces/contracts'

export const EXTENSION_CONFIRM_INSTALL_CHANNEL = 'browser-shell:extensions:confirm-install'
export const EXTENSION_GET_BROWSER_DISPLAY_NAME_CHANNEL =
  'browser-shell:extensions:get-browser-display-name'

export type BrowserShellExtensionInstallWarning = string

export type BrowserShellExtensionInstallConfirmRequest = {
  browserSurface?: BrowserShellBrowserSurface
  extensionId: string
  iconUrl?: string
  name?: string
  sourceOrigin?: string
  warnings?: BrowserShellExtensionInstallWarning[]
}

export type BrowserShellExtensionInstallConfirmResponse = {
  install: boolean
}

export type BrowserShellExtensionBrowserDisplayNameResponse = {
  browserName: string
}
