export const NATIVE_ACTIVE_TAB_CLOSE_FAST_CHANNEL =
  'browser-shell:native-active-tab:close-fast'
export const NATIVE_ACTIVE_TAB_CLOSE_COMMITTED_EVENT =
  'browser-shell:native-active-tab:close-committed'

/**
 * BrowserWindow snapshots expose TabStripModel's singular active tab as
 * "focused". "active"/"highlighted" are multi-selection compatibility flags.
 * Missing or ambiguous selection must never pick a different tab to close.
 */
export function nativeActiveTabForClose<T extends {
  readonly focused?: boolean
  readonly webContentsHandleId?: number
}>(tabs: readonly T[]): T | null {
  const focused = tabs.filter((tab) => tab.focused === true)
  if (focused.length !== 1) return null
  const tab = focused[0]
  return Number.isInteger(tab.webContentsHandleId) && Number(tab.webContentsHandleId) > 0
    ? tab
    : null
}

export interface NativeActiveTabCloseFastRequest {
  tabId: number
  activateTabId?: number
  causeJson: string
  restoreToken?: string
}

export interface NativeActiveTabCloseFastResult {
  closed: boolean
  reason?: string
  activeTabId: number
  revision: number
  layoutRevision: number
  serviceTotalMs?: number
  restoreRegistrationMs?: number
  nativeMutationMs?: number
  ackStateMs?: number
}

export interface NativeActiveTabCloseCommittedPayload {
  request: NativeActiveTabCloseFastRequest
  result: NativeActiveTabCloseFastResult
}
