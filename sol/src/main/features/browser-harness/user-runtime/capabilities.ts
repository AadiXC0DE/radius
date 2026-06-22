export const BROWSER_RUN_TAB_CAPABILITIES = {
  observation: ['observe', 'visibleDom', 'screenshot', 'inspect', 'inspectRoutes'],
  query: ['searchPage', 'findText', 'findElements'],
  nativeInput: ['click', 'doubleClick', 'move', 'drag', 'type', 'keypress', 'scroll'],
  domInput: ['click', 'doubleClick', 'scroll', 'type', 'keypress'],
  autofill: ['state', 'trigger', 'accept', 'dismiss', 'passwords.fillBestMatch'],
  clipboard: ['readText', 'writeText', 'read', 'write'],
  storage: ['indexedDB.listDatabases', 'indexedDB.describeDatabase', 'indexedDB.sampleStore'],
  navigation: ['goto', 'goBack', 'goForward', 'reload', 'url', 'getURL', 'frames'],
  playwrightMouse: ['mouse.move', 'mouse.click', 'mouse.wheel'],
  locators: ['locator', 'frameLocator', 'getByRole', 'getByText', 'getByLabel', 'getByPlaceholder', 'getByTestId'],
  locatorActions: [
    'click', 'dblclick', 'hover', 'fill', 'clear', 'replaceText', 'type', 'press', 'selectOption', 'check', 'uncheck', 'isChecked',
    'getAttribute', 'innerText', 'textContent', 'isVisible', 'isEnabled', 'focus', 'boundingBox',
    'count', 'all', 'first', 'last', 'nth', 'filter', 'scrollIntoViewIfNeeded', 'waitFor', 'evaluate', 'evaluateAll',
  ],
  solwright: ['observe', 'controls', 'selectOption', 'expectPopup', 'dragAndDrop'],
  network: ['startCapture', 'collect', 'stop', 'captureResponses'],
  workbench: {
    note: 'The browser_run cell is a web-flavored JS workbench, not a Node REPL and not the page.',
    globals: [
      'fetch', 'URL', 'URLSearchParams', 'Headers', 'Request', 'Response', 'Blob', 'File', 'FormData',
      'btoa', 'atob', 'TextEncoder', 'TextDecoder', 'crypto', 'structuredClone', 'queueMicrotask',
      'console', 'setTimeout', 'clearTimeout',
    ],
    unavailable: ['Buffer', 'process', 'require', 'window', 'document', 'location'],
  },
  pageEvaluation: {
    note: 'tab.playwright.evaluate / page.evaluate run in a read-only isolated world; document, window, and location are available there.',
    readonly: true,
  },
  guardrails: [
    'page evaluation runs read-only in an isolated world: document.cookie reads empty, localStorage/sessionStorage/indexedDB are undefined, and writes to cookies/storage/globals/navigation are blocked',
    'use tab.playwright.evaluate(() => ...) for page DOM (document/window/location); workbench-level code has no document/window/location',
    'no hidden input/password/cookie/localStorage/sessionStorage/indexedDB token extraction; use tab.storage.indexedDB helpers only for bounded, current-origin metadata/samples',
    'navigation, clicks, and fetch are command-gated: the chat page and file: URLs are blocked',
    'browser_claim_tab cannot claim the chat page',
  ],
} as const

export type BrowserRunTabCapabilities = typeof BROWSER_RUN_TAB_CAPABILITIES
