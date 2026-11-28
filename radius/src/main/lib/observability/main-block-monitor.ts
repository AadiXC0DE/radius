import { MAIN_BLOCK_REPORT_THRESHOLD_MS, type MainBlockDetail } from './main-block-reporter'

/** How often the owner calls `tick()`. Coarse is fine against a 5 s threshold. */
export const MAIN_BLOCK_TICK_MS = 100

/** How long a block candidate waits for a late `resume` before it is reported. */
export const MAIN_BLOCK_POWER_GRACE_MS = 5_000

export type MainBlockPowerEvent = 'suspend' | 'resume' | 'lock-screen' | 'unlock-screen'

/**
 * Measures the longest time the main thread kept the event loop from turning
 * in a sampled window. The owner calls `tick()` from a repeating timer; the
 * time between two ticks is a gap. A gap also grows when nothing ran at all,
 * so two idle causes are removed before reporting:
 *
 * - Marked native modals (`duringNativeModal`). Their time is subtracted from
 *   the gap they fall in. Work in the same turn, before, between or after the
 *   modals, stays in the gap and is still reported.
 * - System sleep. The clock keeps counting while the machine sleeps. A window
 *   with a suspend, resume or unlock is discarded. After a wake the overdue
 *   sampler can run before `resume` is delivered, so a candidate is held for a
 *   short grace period and dropped if the event arrives in it.
 */
export function createMainBlockMonitor(options: {
  report: (blockedMs: number, detail: MainBlockDetail) => void
  now?: () => number
  defer?: (run: () => void, delayMs: number) => void
}) {
  const { report } = options
  const now = options.now ?? (() => performance.now())
  const defer = options.defer ?? ((run, delayMs) => { setTimeout(run, delayMs).unref() })
  let windowStartedAt = now()
  let lastTickAt = windowStartedAt
  let maxGapMs = 0
  /** Modal time inside the gap that is still open. */
  let gapModalMs = 0
  let windowModalMs = 0
  let modalEnteredAt: number | undefined
  let suspended = false
  let locked = false
  let lastPowerEventAt = -Infinity
  const sleptSince = (since: number) => suspended || locked || lastPowerEventAt >= since
  /** Books modal time up to `at`; an open modal continues from there. */
  const bookModal = (at: number, stillOpen: boolean) => {
    if (modalEnteredAt === undefined) return
    gapModalMs += at - modalEnteredAt
    windowModalMs += at - modalEnteredAt
    modalEnteredAt = stillOpen ? at : undefined
  }

  /** The loop turned: closes the gap since the previous turn. */
  const closeGap = (at: number) => {
    // A modal is open here only if the loop is pumped while it runs.
    bookModal(at, true)
    maxGapMs = Math.max(maxGapMs, at - lastTickAt - gapModalMs)
    lastTickAt = at
    gapModalMs = 0
  }

  return {
    tick(): void {
      closeGap(now())
    },
    powerEvent(event: MainBlockPowerEvent): void {
      const at = now()
      // Unlock follows the wake/lock it belongs to, so it also ends a suspend
      // whose `resume` was not observed.
      if (event === 'suspend') suspended = true
      else if (event === 'resume') suspended = false
      else if (event === 'lock-screen') locked = true
      else if (event === 'unlock-screen') { suspended = false; locked = false }
      lastPowerEventAt = at
      // Neither the gap that spans the sleep/lock nor anything before it counts.
      bookModal(at, true)
      maxGapMs = 0
      lastTickAt = at
      gapModalMs = 0
    },
    modalEntered(): void {
      modalEnteredAt = now()
    },
    modalExited(): void {
      bookModal(now(), false)
    },
    /** Ends the current window and returns its longest gap. Call once per sample. */
    sample(usage: { cpuPercent: number; uptimeSeconds: number }): number {
      const at = now()
      // The sampler is a turn too; a block that just ended belongs to this window.
      closeGap(at)
      const startedAt = windowStartedAt
      const blockedMs = maxGapMs
      const detail: MainBlockDetail = { ...usage, windowMs: at - startedAt, nativeModalMs: windowModalMs }
      windowStartedAt = at
      maxGapMs = 0
      windowModalMs = 0
      if (blockedMs >= MAIN_BLOCK_REPORT_THRESHOLD_MS && !sleptSince(startedAt)) {
        defer(() => { if (!sleptSince(startedAt)) report(blockedMs, detail) }, MAIN_BLOCK_POWER_GRACE_MS)
      }
      return blockedMs
    },
  }
}
