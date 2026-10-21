// Budgeting for tab.inspectRoutes: several navigations inside one browser_run
// cell must fit the cell, not each take the full navigate timeout. Pure, so it
// is unit-tested without a WebContents.

/** Time to leave for the final page inspection + the result envelope. */
export const INSPECT_ROUTES_RESERVE_MS = 2_500
/** Below this, another navigation is not worth starting. */
export const INSPECT_ROUTES_MIN_ROUTE_MS = 1_500

export type InspectRouteBudget =
  | { proceed: true; timeoutMs: number }
  | { proceed: false; reason: 'cell-budget'; remainingMs: number }

/**
 * Decide whether to visit the next route and how long its navigation may
 * take. `remainingMs` is the cell's remaining budget (null when no deadline is
 * known, e.g. outside a cell); `navigateTimeoutMs` is the normal per-navigation
 * cap. The per-route timeout never exceeds what the cell has left minus the
 * reserve, so a slow route fails fast and the routes already inspected are
 * returned instead of the whole cell timing out with nothing.
 */
export function inspectRouteBudget(remainingMs: number | null | undefined, navigateTimeoutMs: number): InspectRouteBudget {
  if (remainingMs === null || remainingMs === undefined || !Number.isFinite(remainingMs)) {
    return { proceed: true, timeoutMs: navigateTimeoutMs }
  }
  const available = Math.floor(remainingMs - INSPECT_ROUTES_RESERVE_MS)
  if (available < INSPECT_ROUTES_MIN_ROUTE_MS) return { proceed: false, reason: 'cell-budget', remainingMs: Math.max(0, Math.floor(remainingMs)) }
  return { proceed: true, timeoutMs: Math.min(navigateTimeoutMs, available) }
}
