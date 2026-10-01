export const BROWSER_RUN_TAB_CAPABILITIES = {
  observation: ['ax.get', 'ax.snapshot', 'observe', 'visibleDom', 'screenshot', 'inspect', 'inspectRoutes'],
  ax: {
    note: 'tab.ax.get() returns the accessibility tree the observation shows: one line per element ("- role \\"name\\" [state] [ref=eN]"), nested by hierarchy, text in reading order. Act on a ref directly; refs stay valid until the element is removed.',
    read: ['get({ maxChars?, root?, mode?: "full" | "diff" | "auto" })', 'snapshot()'],
    diff: 'The first tab.ax.get() on a document returns the whole tree; later calls return only added (+) and removed (-) lines with their unchanged ancestors for context. Pass { mode: "full" } to re-read everything.',
    actions: ['click', 'dblclick', 'hover', 'fill', 'clear', 'replaceText', 'type', 'press', 'check', 'uncheck', 'selectOption', 'scrollIntoView', 'focus', 'innerText', 'textContent', 'getAttribute', 'inputValue', 'isVisible', 'isHidden', 'isEnabled', 'isDisabled', 'isEditable', 'isChecked', 'count', 'boundingBox', 'locator', 'ref (alias of locator: tab.ax.ref("e12") → locator)'],
    example: 'const tree = await tab.ax.get(); await tab.ax.fill("e14", "radius"); await tab.ax.press("e14", "Enter"); return await tab.ax.get({ maxChars: 8000 })',
  },
  query: ['searchPage', 'findText', 'findElements(selector) → element array (also .total, .showing, .text)'],
  nativeInput: ['click', 'doubleClick', 'move', 'drag', 'type', 'keypress', 'scroll'],
  domInput: ['click', 'doubleClick', 'scroll', 'type', 'keypress'],
  autofill: ['state', 'trigger', 'accept', 'dismiss', 'passwords.fillBestMatch'],
  clipboard: ['readText', 'writeText', 'read', 'write'],
  storage: ['indexedDB.listDatabases', 'indexedDB.describeDatabase', 'indexedDB.sampleStore'],
  navigation: ['goto', 'goBack', 'goForward', 'reload', 'url', 'getURL', 'frames'],
  playwrightMouse: ['mouse.move', 'mouse.click', 'mouse.dblclick', 'mouse.down', 'mouse.up', 'mouse.wheel'],
  locators: ['locator', 'frameLocator', 'getByRole', 'getByText', 'getByLabel', 'getByPlaceholder', 'getByTestId'],
  locatorActions: [
    'click', 'dblclick', 'hover', 'fill', 'clear', 'replaceText', 'type', 'press', 'selectOption', 'check', 'uncheck', 'isChecked',
    'getAttribute', 'innerText', 'textContent', 'innerHTML', 'inputValue', 'selectedValues', 'allTextContents', 'allInnerTexts',
    'isVisible', 'isHidden', 'isEnabled', 'isDisabled', 'isEditable', 'isFocused', 'isInViewport', 'setChecked', 'focus', 'blur',
    'selectText', 'pressSequentially', 'dispatchEvent', 'ariaSnapshot', 'ariaRole', 'computedStyle', 'boundingBox',
    'count', 'all', 'first', 'last', 'nth', 'filter', 'scrollIntoViewIfNeeded', 'waitFor', 'evaluate', 'evaluateAll',
  ],
  radiuswright: ['observe', 'controls', 'selectOption', 'expectPopup', 'dragAndDrop', 'setCombobox', 'setDate', 'setRange'],
  widgets: {
    targets: 'Each setter takes a locator (tab.radiuswright.* or tab.playwright.*), a CSS selector string, a RegExp or name for the control\'s accessible name, or { role, name } / { label } / { placeholder } / { text } / { selector }.',
    note: 'Composite setters for widgets that only change value through a commit protocol. Each re-reads the committed value and returns it; on failure it returns the observed options so your retry is informed. An autocomplete is not set until an option is selected — never press Enter to commit a suggestion.',
    setCombobox: 'await tab.radiuswright.setCombobox(tab.radiuswright.getByRole("combobox", { name: "Flying from" }), "Las Vegas", { choose: "Las Vegas (LAS)" }) → { ok, committed, chosen } | { ok:false, availableOptions }',
    setDate: 'await tab.radiuswright.setDate(tab.radiuswright.getByLabel("Start date"), "2026-03-15", { monthName: "March", dayName: "15" }) → fills directly, else drives the picker popup',
    setRange: 'await tab.radiuswright.setRange({ minField: tab.radiuswright.getByPlaceholder("Min"), maxField: tab.radiuswright.getByPlaceholder("Max"), min: 25, max: 200, apply: tab.radiuswright.getByRole("button", { name: "Apply" }), verifyUrlParam: "price_max=200" })',
  },
  network: ['startCapture', 'collect', 'stop', 'captureResponses'],
  verification: {
    note: 'Verify outcomes against live page state, not against what your code returned. tab.expect(...) re-reads the page; tab.checkpoint(...) records a falsifiable verification-ledger entry. Mark the final result state with { decisive: true } to capture a proof screenshot of the working tab.',
    expect: [
      'toBeVisible', 'toBeHidden', 'toBeEnabled', 'toBeDisabled', 'toBeChecked', 'toBeEditable', 'toBeAttached', 'toBeEmpty', 'toBeFocused', 'toBeInViewport',
      'toHaveCount', 'toHaveCountGreaterThan', 'toHaveCountAtLeast',
      'toHaveText', 'toContainText', 'toHaveValue', 'toHaveValues', 'toHaveClass', 'toContainClass', 'toHaveId', 'toHaveCSS', 'toHaveRole', 'toHaveAttribute', 'toHaveURL', 'toHaveTitle',
      'not.<matcher> negates any of the above (e.g. tab.expect(loc).not.toContainText("Sold out"))',
    ],
    checkpoint: ['claim', 'assert', 'decisive', 'note'],
    example: 'await tab.checkpoint({ claim: "price filter applied", assert: [tab.expect(tab.getByText(/under \\$50/)).toBeVisible(), tab.expect(tab.locator(".results .item")).toHaveCountGreaterThan(0), tab.expect(tab).toHaveURL(/price_max=50/)], decisive: true })',
  },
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
