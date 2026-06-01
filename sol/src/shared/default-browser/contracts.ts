export const DEFAULT_BROWSER_GET_STATUS_CHANNEL = 'browser-shell:default-browser:get-status'
export const DEFAULT_BROWSER_SET_CHANNEL = 'browser-shell:default-browser:set'

export interface DefaultBrowserStatus {
  isDefault: boolean
  canPrompt: boolean
}

export interface SetDefaultBrowserResponse extends DefaultBrowserStatus {
  success: boolean
}
