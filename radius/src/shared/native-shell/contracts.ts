export const NATIVE_BROWSER_SHELL_SHOW_CHANNEL = 'native-browser-shell:show'
export const NATIVE_BROWSER_SHELL_UPDATE_CHANNEL = 'native-browser-shell:update'
export const NATIVE_BROWSER_SHELL_HIDE_CHANNEL = 'native-browser-shell:hide'
export const NATIVE_BROWSER_SHELL_FOCUS_ADDRESS_CHANNEL = 'native-browser-shell:focus-address'
export const NATIVE_BROWSER_SHELL_INTENT_EVENT = 'native-browser-shell:intent'

export const NATIVE_BROWSER_SHELL_SIDEBAR_WIDTH = 248
export const NATIVE_BROWSER_SHELL_TOOLBAR_HEIGHT = 52

export interface NativeBrowserShellTab {
  tabId: number
  title: string
  url: string
  active: boolean
  pinned: boolean
  loading: boolean
}

export interface NativeBrowserShellState {
  shellId: string
  profileName: string
  accentColor: string
  dark: boolean
  activeTabId: number | null
  activeUrl: string
  canGoBack: boolean
  canGoForward: boolean
  loading: boolean
  tabs: NativeBrowserShellTab[]
}

export type NativeBrowserShellIntent =
  | { shellId: string; action: 'activate-tab' | 'close-tab'; tabId: number }
  | { shellId: string; action: 'new-tab' | 'go-back' | 'go-forward' | 'reload' | 'stop' }
  | { shellId: string; action: 'navigate'; value: string }
