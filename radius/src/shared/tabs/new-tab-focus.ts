export const NEW_TAB_ADDRESS_BAR_FOCUS_REQUEST_CHANNEL =
  'browser-shell:new-tab:address-bar-focus-request'

export interface NewTabAddressBarFocusRequest {
  operationId: string
  targetTabId: number
}
