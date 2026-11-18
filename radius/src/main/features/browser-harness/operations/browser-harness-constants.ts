export const BROWSER_RUN_TIMEOUT_MS = 30_000
export const BROWSER_STATE_TIMEOUT_MS = 5_000
export const BROWSER_NAVIGATE_TIMEOUT_MS = 30_000
export const BROWSER_SCREENSHOT_TIMEOUT_MS = 10_000
export const BROWSER_INPUT_TIMEOUT_MS = 5_000
export const BROWSER_PAGE_QUERY_TIMEOUT_MS = 5_000
export const BROWSER_WAIT_TIMEOUT_MS = 30_000
export const BROWSER_STATE_TEXT_LIMIT = 4_000
export const BROWSER_VISIBLE_DOM_TEXT_LIMIT = 6_000

export const READ_ONLY_BROWSER_HARNESS_METHODS = new Set([
  'browser_active_target',
  'browser_content_blocking_diagnostics',
  'browser_observe',
  'browser_state',
  'browser_screenshot',
  'browser_visible_dom',
  'browser_window_capture',
  'browser_tabs',
  'browser_wait',
])
