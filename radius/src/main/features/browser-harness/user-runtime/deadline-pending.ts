import type { BrowserTelemetryTimeoutPending } from '@inspector/contracts'
import { isActionReceipt, isPageObservationReceipt, receiptMethodPath } from './after-action.ts'
import type { OperationReceipt } from './operation-review.ts'

const NAVIGATION_VERBS = new Set([
  'goto', 'goBack', 'goForward', 'reload', 'loadURL', 'inspectRoutes',
  'waitForLoadState', 'waitForURL', 'waitForNavigation',
])

function pendingKind(method: string): Exclude<BrowserTelemetryTimeoutPending, 'none' | 'script'> {
  const verb = receiptMethodPath(method).split('.').pop() ?? ''
  // Navigation verbs are also action verbs, and its waits are also waits:
  // check them first so a slow page load is not reported as a stuck click.
  if (NAVIGATION_VERBS.has(verb)) return 'navigation'
  if (/^(?:wait|waitFor\w*|expect\w*|to[A-Z]\w*|assert\w*|verify\w*|checkpoint)$/.test(verb)) return 'wait'
  if (isActionReceipt(method)) return 'action'
  if (isPageObservationReceipt(method)) return 'observation'
  return 'other'
}

/**
 * What a cell was waiting on when its deadline passed, as a closed category.
 *
 * The oldest harness call still in flight is the one that held the cell: with
 * concurrent calls it is the one the others were started beside. No call in
 * flight means the cell's own code was still running (a sleep, a fetch, a
 * loop). Only the category and an age leave this function, never the method
 * path, which can embed selectors.
 */
export function describePendingAtDeadline(
  operations: ReadonlyArray<Pick<OperationReceipt, 'method' | 'status' | 'startedAtMs'>>,
  now: number = Date.now(),
): { pending: BrowserTelemetryTimeoutPending; pendingMs: number } {
  let oldest: Pick<OperationReceipt, 'method' | 'status' | 'startedAtMs'> | undefined
  for (const operation of operations) {
    if (operation.status === 'pending' && (!oldest || operation.startedAtMs < oldest.startedAtMs)) oldest = operation
  }
  if (!oldest) return { pending: 'script', pendingMs: 0 }
  return { pending: pendingKind(oldest.method), pendingMs: Math.max(0, now - oldest.startedAtMs) }
}
