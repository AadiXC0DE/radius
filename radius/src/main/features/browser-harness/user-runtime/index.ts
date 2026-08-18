/**
 * Public surface of the `user-runtime` subfeature. Consumers should import
 * from here (`features/browser-harness/user-runtime`) rather than reaching
 * into the per-facade files; the internal layout is allowed to change.
 */

export {
  runBrowserHarnessCode,
  type BrowserRunRuntimeOptions,
} from './main.ts'

export {
  inspectBrowserRunPage,
  normalizeBrowserRunInspectRoutesOptions,
  resolveBrowserRunInspectRouteUrls,
  discoverBrowserRunInspectRouteUrls,
} from './inspection.ts'

export {
  sendClickToWebContents,
  sendDoubleClickToWebContents,
  sendDragToWebContents,
  sendScrollToWebContents,
  sendKeypressToWebContents,
  showBrowserRunCursor,
  type BrowserRunCursorMove,
} from './native-input.ts'

export {
  clampTimeout,
  normalizeBrowserRunKey,
  parseBrowserRunClickInput,
  parseBrowserRunDomNodeInput,
  parseBrowserRunDomScrollInput,
  parseBrowserRunDragInput,
  parseBrowserRunKeypressInput,
  parseBrowserRunMoveInput,
  parseBrowserRunNavigateInput,
  parseBrowserRunScrollInput,
  parseBrowserRunTypeInput,
  type BrowserRunClickInput,
  type BrowserRunDomNodeInput,
  type BrowserRunDragInput,
  type BrowserRunKeypressInput,
  type BrowserRunScrollInput,
  type BrowserRunTypeInput,
} from './inputs.ts'

export {
  BROWSER_RUN_INPUT_TIMEOUT_MS,
  BROWSER_RUN_NAVIGATE_TIMEOUT_MS,
  BROWSER_RUN_SESSION_TTL_MS,
  BROWSER_RUN_TEXT_LIMIT,
  BROWSER_RUN_VISIBLE_DOM_LIMIT,
  BROWSER_RUN_WAIT_TIMEOUT_MS,
} from './constants.ts'

export { BROWSER_RUN_TAB_CAPABILITIES, type BrowserRunTabCapabilities } from './capabilities.ts'

export { type BrowserRunActionTraceMode } from './action-trace.ts'
