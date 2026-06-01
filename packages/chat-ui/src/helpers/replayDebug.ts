/**
 * Runtime flag used by the browser-shell replay test harness to opt
 * into rendering extra `data-replay-*` attributes and per-item debug
 * metadata wrappers. Tests flip the flag via Playwright's
 * `addInitScript` *before* the renderer mounts, e.g.:
 *
 *   await window.addInitScript(() => {
 *     ;(globalThis as any).__BROWSER_SHELL_REPLAY_DEBUG_ENABLED__ = true
 *   })
 *
 * In production (and in any non-test renderer) this returns `false`,
 * so the debug wrappers and attributes are skipped entirely — no
 * extra DOM nodes, no extra `useEffect`, no global mutation.
 */
declare global {
  interface Window {
    __BROWSER_SHELL_REPLAY_DEBUG_ENABLED__?: boolean
  }
}

export function isReplayDebugEnabled(): boolean {
  return typeof window !== 'undefined' && window.__BROWSER_SHELL_REPLAY_DEBUG_ENABLED__ === true
}
