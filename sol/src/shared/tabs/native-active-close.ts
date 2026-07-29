export const NATIVE_ACTIVE_TAB_CLOSE_FAST_CHANNEL =
  'browser-shell:native-active-tab:close-fast'
export const NATIVE_ACTIVE_TAB_CLOSE_COMMITTED_EVENT =
  'browser-shell:native-active-tab:close-committed'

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
  orderedTabIds: number[]
}
