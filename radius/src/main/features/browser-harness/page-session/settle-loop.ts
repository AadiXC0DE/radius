// Pure, DOM-free settle-to-actionable loop.
//
// This is the source of truth for the retry logic that lets a locator action
// wait for a transient state (page mid-render, overlay animating in, menu
// expanding) to settle before failing. The in-page locator engine
// (`helper-source.ts`) ships via `Function.prototype.toString()`, so it cannot
// import this module at runtime — it inlines a byte-equivalent copy of
// `isFatalPrepError` / `runSettleLoop`. `settle-loop.test.ts` unit-tests this
// copy directly and asserts behavioural parity with the inlined copy so the two
// cannot drift. Keep this file dependency-free.

export type PrepResult = {
  ok?: boolean
  error?: unknown
  matchCount?: number
  retryable?: boolean
  [key: string]: unknown
}

export type SettleLoopOptions = {
  probe: () => Promise<PrepResult> | PrepResult
  timeoutMs: number
  pollMs: number
  now: () => number
  wait: (ms: number) => Promise<void>
  /**
   * Give up on an `element is not visible` cause after this many ms instead
   * of the full budget: a hidden target sits in a collapsed panel or closed
   * menu and rarely appears by waiting. 0/undefined = wait the full budget.
   */
  hiddenGraceMs?: number
}

// Causes that will never improve by waiting: a stale explicit ref, an ambiguous
// (strict-mode) selector, or a detached node. Everything else — not visible, not
// enabled, not editable, zero box, pointer interception — is transient and worth
// retrying until the deadline.
export function isFatalPrepError(result: PrepResult | null | undefined): boolean {
  if (!result || typeof result !== 'object') return true
  if (result.ok === true) return false
  if (result.retryable === false) return true
  if (result.matchCount === 0) return result.retryable !== true
  const error = typeof result.error === 'string' ? result.error : ''
  if (error.indexOf('strict mode violation') === 0) return true
  if (error.indexOf('element not found') === 0) return result.retryable !== true
  if (error === 'element is not attached to the DOM') return true
  return false
}

export async function runSettleLoop(options: SettleLoopOptions): Promise<PrepResult> {
  const { probe, timeoutMs, pollMs, now, wait } = options
  const hiddenGraceMs = typeof options.hiddenGraceMs === 'number' && options.hiddenGraceMs > 0 ? options.hiddenGraceMs : 0
  const startedAt = now()
  let last = await probe()
  if (last && last.ok === true) return last
  if (isFatalPrepError(last)) return last
  const budget = timeoutMs > 0 ? timeoutMs : 0
  // budget <= 0 → single-shot: return the original cause unchanged so the
  // gated-off default (timeoutMs = 0) is byte-for-byte legacy behaviour.
  if (budget <= 0) return last
  const deadline = startedAt + budget
  while (now() < deadline) {
    await wait(pollMs > 0 ? pollMs : 0)
    last = await probe()
    if (last && last.ok === true) return last
    if (isFatalPrepError(last)) return last
    // A target that is still not visible after the grace almost never appears
    // by waiting longer: in 3,248 successful actions across two full-budget
    // eval runs (Sep 26–27 2026) none became visible between 2.5 s and 5 s, and
    // 91% of full-budget hidden timeouts stayed hidden. Give up with the reveal
    // hint instead of burning the rest of the budget.
    if (hiddenGraceMs > 0 && typeof last.error === 'string' && last.error.indexOf('element is not visible') === 0 && now() - startedAt >= hiddenGraceMs) {
      return { ...last, ok: false, error: `Timed out after ${now() - startedAt}ms waiting for element to be actionable: ${last.error}` }
    }
  }
  const cause = last && typeof last.error === 'string' ? last.error : 'element not actionable'
  return { ...last, ok: false, error: `Timed out after ${budget}ms waiting for element to be actionable: ${cause}` }
}
