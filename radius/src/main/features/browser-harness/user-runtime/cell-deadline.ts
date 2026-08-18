// Deadline and settle-grace machinery for browser_run cells. Pure node — this
// module is bundled into the pi runtime extension. See runBrowserHarnessCode
// for how the pieces compose: extendable deadline → natural grace → abort →
// abort grace → epoch fence.

/**
 * A deadline the runtime can push back while the cell is doing work the model
 * should not have to budget for (decisive checkpoint evaluation, currently).
 * Extensions are capped so a hostile loop cannot keep a cell alive forever:
 * the deadline never moves past `startedAt + timeoutMs + maxExtensionMs`.
 */
export class ExtendableCellDeadline {
  private deadlineAt: number
  private readonly hardCapAt: number

  constructor(timeoutMs: number, maxExtensionMs: number, now: number = Date.now()) {
    this.deadlineAt = now + timeoutMs
    this.hardCapAt = now + timeoutMs + Math.max(0, maxExtensionMs)
  }

  /** Ensure at least `ms` of runway remains, within the hard cap. Returns the granted deadline. */
  extend(ms: number, now: number = Date.now()): number {
    const requested = now + Math.max(0, ms)
    this.deadlineAt = Math.min(Math.max(this.deadlineAt, requested), this.hardCapAt)
    return this.deadlineAt
  }

  remainingMs(now: number = Date.now()): number {
    return Math.max(0, this.deadlineAt - now)
  }

  /**
   * Resolves when the (possibly extended) deadline truly passes. Re-arms
   * instead of firing when an extension moved the deadline while waiting.
   */
  expired(): Promise<void> {
    return new Promise((resolve) => {
      const arm = () => {
        const remaining = this.remainingMs()
        if (remaining <= 0) {
          resolve()
          return
        }
        // Deliberately keeps the event loop alive: the runner's race depends on
        // this firing, and its lifetime is bounded by timeoutMs + the extension cap.
        setTimeout(arm, remaining)
      }
      arm()
    })
  }
}

export type CellSettleOutcome<T> =
  | { settled: 'resolved'; value: T }
  | { settled: 'rejected'; error: unknown }
  | { settled: 'pending' }

/**
 * Wait up to `graceMs` for an already-running promise to settle. Never throws:
 * the caller decides what a rejection means (during natural grace it is a real
 * cell error; after an abort it is usually just the abort unwinding).
 */
export async function settleWithin<T>(promise: Promise<T>, graceMs: number): Promise<CellSettleOutcome<T>> {
  let timer: NodeJS.Timeout | undefined
  const pending = new Promise<{ settled: 'pending' }>((resolve) => {
    // Not unref'd: the grace outcome must fire even in a quiescent process.
    timer = setTimeout(() => resolve({ settled: 'pending' }), Math.max(0, graceMs))
  })
  try {
    return await Promise.race([
      promise.then(
        (value) => ({ settled: 'resolved', value } as const),
        (error) => ({ settled: 'rejected', error } as const),
      ),
      pending,
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}
