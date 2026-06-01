export const BROWSER_RUN_TAB_CAPABILITIES = {
  observation: ['observe', 'visibleDom', 'screenshot', 'inspect', 'inspectRoutes'],
  query: ['searchPage', 'findText', 'findElements'],
  nativeInput: ['click', 'doubleClick', 'move', 'drag', 'type', 'keypress', 'scroll'],
  domInput: ['click', 'doubleClick', 'scroll', 'type', 'keypress'],
  autofill: ['state', 'trigger', 'accept', 'dismiss', 'passwords.fillBestMatch'],
  clipboard: ['readText', 'writeText', 'read', 'write'],
  locators: ['locator', 'frameLocator', 'getByRole', 'getByText', 'getByLabel', 'getByPlaceholder', 'getByTestId'],
  solwright: ['observe', 'controls', 'selectOption', 'expectPopup', 'dragAndDrop'],
  guardrails: [
    'read-only page evaluation by default',
    'no hidden input/password/cookie/localStorage/token extraction',
    'browser_claim_tab cannot claim the chat page',
  ],
} as const

export type BrowserRunTabCapabilities = typeof BROWSER_RUN_TAB_CAPABILITIES
