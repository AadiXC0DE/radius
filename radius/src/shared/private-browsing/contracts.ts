import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'

export const PRIVATE_BROWSING_OPEN_WINDOW_CHANNEL = 'browser-shell:private-browsing:open-window'
export const PRIVATE_BROWSING_CLOSE_WINDOWS_CHANNEL = 'browser-shell:private-browsing:close-windows'

export type BrowserShellOpenPrivateWindowRequest = {
  url?: string
  show?: boolean
}

export type BrowserShellOpenPrivateWindowResponse = {
  opened: boolean
  windowId?: number
  profile?: BrowserShellProfileRecord
  error?: string
}

export type BrowserShellClosePrivateWindowsResponse = {
  closed: number
}

export type BrowserShellPrivateWindowSummary = {
  windowId: number
  profileId: string
  partition: string
}
