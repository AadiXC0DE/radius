export const BROWSER_RUN_SESSION_TTL_MS = 30 * 60_000
export const BROWSER_RUN_TEXT_LIMIT = 4_000
export const BROWSER_RUN_VISIBLE_DOM_LIMIT = 6_000
export const BROWSER_RUN_WAIT_TIMEOUT_MS = 30_000
// Native input dispatch waits for the renderer to acknowledge the event. Heavy
// sites block their main thread for several seconds during hydration; at 5 s
// those clicks surfaced as timeouts (and were then delivered late). 8 s covers
// the common stalls while still ending well inside a 10 s browser_run cell.
export const BROWSER_RUN_INPUT_TIMEOUT_MS = 8_000
export const BROWSER_RUN_NAVIGATE_TIMEOUT_MS = 30_000
// Per-action settle-to-actionable budget for locator actions (click/fill/etc).
// 0 = single-shot (legacy behaviour); a positive value polls the in-page prep
// until the element becomes actionable or the budget elapses. A first-probe
// success returns immediately, so already-passing flows are unaffected; only
// transient failures (mid-render, animating overlay, expanding menu) poll. Kept
// well under the per-task time budget.
export const DEFAULT_ACTION_TIMEOUT_MS = 5_000
// Extra wall-clock slack for the main-process backstop wrapped around the in-page
// settle loop, so a hung page (e.g. navigation mid-poll) cannot exceed budget.
export const ACTION_SETTLE_BACKSTOP_SLACK_MS = 2_000
