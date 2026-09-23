/**
 * What happens to a turn's browser-control lease when one of its visible chat
 * surfaces detaches.
 *
 *   - `reactivate-remaining`: another live surface is still attached; hand
 *     control to it (existing behaviour).
 *   - `hold-detached`: the last surface went away but the host window that
 *     started the turn is alive. The user closed or hid the chat panel; the run
 *     should keep going in the background and the panel can be reopened. Main
 *     keeps the lease refreshed itself until a surface re-attaches, the turn
 *     ends, or the host window dies.
 *   - `stale`: nobody can vouch for the turn any more (heartbeat timeout from a
 *     frozen renderer, host window destroyed, agent-initiated turn with no
 *     host). Browser tools fail closed until a surface reconnects.
 */
export type BrowserControlDetachOutcome = 'reactivate-remaining' | 'hold-detached' | 'stale'

export const BROWSER_CONTROL_HOLD_REASONS: ReadonlySet<string> = new Set([
  'last-control-surface-detached',
  'renderer-destroyed',
])

export function resolveBrowserControlDetachOutcome(input: {
  staleReason: string
  hasRemainingActiveAttachment: boolean
  hostAlive: boolean
}): BrowserControlDetachOutcome {
  if (input.hasRemainingActiveAttachment) return 'reactivate-remaining'
  if (input.hostAlive && BROWSER_CONTROL_HOLD_REASONS.has(input.staleReason)) return 'hold-detached'
  return 'stale'
}
