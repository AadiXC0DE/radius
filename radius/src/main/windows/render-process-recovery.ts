/**
 * Host-window render-process recovery policy.
 *
 * Radius's host renderer can die with `render-process-gone` (e.g. a V8
 * pointer-compression "cage" exhaustion crash: reason `crashed`/`oom`). Without
 * recovery the window simply goes blank, because nothing reloads the host page.
 * This module decides whether to auto-reload after such a death.
 *
 * Two guards:
 *  - a short SLIDING WINDOW (3 / 60s) stops a TIGHT crash→reload→crash storm
 *    (a renderer that dies immediately on reload);
 *  - a longer CIRCUIT BREAKER (6 / 30min) stops a SLOW OOM loop — a renderer
 *    that lives a minute or two, OOMs, reloads and re-detonates. Such a loop
 *    never fills the 60s window, so without the breaker it would reload forever.
 *
 * Kept free of Electron imports so the policy is unit-testable in isolation.
 */

export const RENDER_PROCESS_RECOVERY_MAX_ATTEMPTS = 3
export const RENDER_PROCESS_RECOVERY_WINDOW_MS = 60_000

/** Cumulative circuit breaker for slow loops that never fill the short window. */
export const RENDER_PROCESS_RECOVERY_CIRCUIT_MAX_ATTEMPTS = 6
export const RENDER_PROCESS_RECOVERY_CIRCUIT_WINDOW_MS = 1_800_000 // 30 minutes

/**
 * Reasons we treat as recoverable by reloading the host page. We deliberately
 * exclude `clean-exit` (intentional teardown) and `killed`/`abnormal-exit`
 * (often an intentional process kill / shutdown), which should not trigger an
 * automatic reload.
 */
const RECOVERABLE_REASONS: ReadonlySet<string> = new Set([
  'crashed',
  'oom',
  'launch-failed',
  'integrity-failure',
])

export type RenderProcessRecoveryOutcome =
  | 'recoverable'
  | 'non-recoverable-reason'
  | 'attempts-exhausted'
  | 'circuit-open'

export interface RenderProcessRecoveryDecision {
  recover: boolean
  outcome: RenderProcessRecoveryOutcome
  /** Attempts within the short sliding window (tight-storm guard). */
  attemptsInWindow: number
  /** Attempts within the long circuit window (slow-loop breaker). */
  attemptsInCircuitWindow: number
}

/** Drop attempt timestamps older than the sliding window. */
export function pruneRecoveryAttempts(
  timestamps: readonly number[],
  now: number,
  windowMs: number = RENDER_PROCESS_RECOVERY_WINDOW_MS,
): number[] {
  return timestamps.filter((timestamp) => now - timestamp < windowMs)
}

/**
 * Decide whether a `render-process-gone` event should trigger an automatic
 * host-page reload. Pure function: callers track the attempt timestamps.
 */
export function planRenderProcessRecovery(args: {
  reason: string
  recentAttempts: readonly number[]
  now: number
  windowMs?: number
  maxAttempts?: number
  circuitWindowMs?: number
  circuitMaxAttempts?: number
}): RenderProcessRecoveryDecision {
  const windowMs = args.windowMs ?? RENDER_PROCESS_RECOVERY_WINDOW_MS
  const maxAttempts = args.maxAttempts ?? RENDER_PROCESS_RECOVERY_MAX_ATTEMPTS
  const circuitWindowMs = args.circuitWindowMs ?? RENDER_PROCESS_RECOVERY_CIRCUIT_WINDOW_MS
  const circuitMaxAttempts = args.circuitMaxAttempts ?? RENDER_PROCESS_RECOVERY_CIRCUIT_MAX_ATTEMPTS

  // Retain attempts over the longer circuit window, then derive the short-window
  // count from that set — so a slow loop's history is not pruned away each time.
  const retained = pruneRecoveryAttempts(args.recentAttempts, args.now, circuitWindowMs)
  const attemptsInCircuitWindow = retained.length
  const attemptsInWindow = retained.filter((timestamp) => args.now - timestamp < windowMs).length

  if (!RECOVERABLE_REASONS.has(args.reason)) {
    return { recover: false, outcome: 'non-recoverable-reason', attemptsInWindow, attemptsInCircuitWindow }
  }
  if (attemptsInCircuitWindow >= circuitMaxAttempts) {
    return { recover: false, outcome: 'circuit-open', attemptsInWindow, attemptsInCircuitWindow }
  }
  if (attemptsInWindow >= maxAttempts) {
    return { recover: false, outcome: 'attempts-exhausted', attemptsInWindow, attemptsInCircuitWindow }
  }
  return { recover: true, outcome: 'recoverable', attemptsInWindow, attemptsInCircuitWindow }
}
