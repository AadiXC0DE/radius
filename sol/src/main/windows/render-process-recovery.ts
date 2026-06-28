/**
 * Host-window render-process recovery policy.
 *
 * Sol's host renderer can die with `render-process-gone` (e.g. a V8
 * pointer-compression "cage" exhaustion crash: reason `crashed`/`oom`). Without
 * recovery the window simply goes blank, because nothing reloads the host page.
 * This module decides whether to auto-reload after such a death, with a sliding
 * window guard so a renderer that crashes immediately on reload cannot create a
 * crash → reload → crash storm.
 *
 * Kept free of Electron imports so the policy is unit-testable in isolation.
 */

export const RENDER_PROCESS_RECOVERY_MAX_ATTEMPTS = 3
export const RENDER_PROCESS_RECOVERY_WINDOW_MS = 60_000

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

export interface RenderProcessRecoveryDecision {
  recover: boolean
  outcome: RenderProcessRecoveryOutcome
  attemptsInWindow: number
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
}): RenderProcessRecoveryDecision {
  const windowMs = args.windowMs ?? RENDER_PROCESS_RECOVERY_WINDOW_MS
  const maxAttempts = args.maxAttempts ?? RENDER_PROCESS_RECOVERY_MAX_ATTEMPTS
  const attemptsInWindow = pruneRecoveryAttempts(args.recentAttempts, args.now, windowMs).length

  if (!RECOVERABLE_REASONS.has(args.reason)) {
    return { recover: false, outcome: 'non-recoverable-reason', attemptsInWindow }
  }
  if (attemptsInWindow >= maxAttempts) {
    return { recover: false, outcome: 'attempts-exhausted', attemptsInWindow }
  }
  return { recover: true, outcome: 'recoverable', attemptsInWindow }
}
