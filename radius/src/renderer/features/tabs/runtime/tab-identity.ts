/**
 * Tab identity as reported by the fork.
 *
 * The fork mints one id per tab: the renderer handle id (`handle.id`), the
 * holder id, the main-process `webContents.id` and the chrome.tabs id are the
 * same Chromium SessionID, and `handle.browserTabId` is seeded with it at
 * construction. Radius therefore reads identity straight from the handle and
 * never substitutes one field for another. If the two numbers ever disagree,
 * or the fork reports no id at all, that is a contract violation; it is
 * recorded here so tests, e2e probes and dev consoles can see it, rather than
 * being papered over with a fallback.
 */

export interface HandleTabIdentity {
  browserTabId?: number
  browserWindowId?: number
}

export interface TabIdentityHandle {
  readonly id: number
  readonly browserTabId?: number
  readonly browserWindowId?: number
  getBrowserIdentity?: () => HandleTabIdentity | undefined
}

export type TabIdentityDivergence = {
  tabId: number
  browserTabId: number | null
  kind: 'missing' | 'mismatch'
  at: number
}

const MAX_RECORDED_DIVERGENCES = 200
const divergences: TabIdentityDivergence[] = []
const reportedTabIds = new Set<number>()

declare global {
  interface Window {
    __radiusTabIdentityDivergences?: readonly TabIdentityDivergence[]
  }
}

function isId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value)
}

function recordDivergence(tabId: number, browserTabId: number | null, kind: TabIdentityDivergence['kind']): void {
  const entry: TabIdentityDivergence = { tabId, browserTabId, kind, at: Date.now() }
  divergences.push(entry)
  if (divergences.length > MAX_RECORDED_DIVERGENCES) divergences.shift()
  if (typeof window !== 'undefined') window.__radiusTabIdentityDivergences = divergences
  if (reportedTabIds.has(tabId)) return
  reportedTabIds.add(tabId)
  console.error(
    kind === 'missing'
      ? `[tab-identity] fork reported no browserTabId for tab ${tabId}; the one-id-per-tab contract is broken`
      : `[tab-identity] tab ${tabId} reports browserTabId ${browserTabId}; the one-id-per-tab contract is broken`,
  )
}

/** Recorded contract violations, oldest first. Empty on a healthy fork. */
export function getTabIdentityDivergences(): readonly TabIdentityDivergence[] {
  return divergences
}

/** Test hook. */
export function resetTabIdentityDivergences(): void {
  divergences.length = 0
  reportedTabIds.clear()
}

/**
 * Reads the fork-reported identity of a handle. `browserTabId` is checked
 * against `handle.id`; a missing or different value is recorded as a
 * divergence and `handle.id` is returned, because on the unified fork that
 * IS the tab's id. This is the only place such a substitution is allowed to
 * happen, and it never happens silently.
 */
export function readHandleTabIdentity(handle: TabIdentityHandle): { browserTabId: number; browserWindowId: number | null } {
  let reported: number | undefined
  let browserWindowId: number | undefined
  try {
    reported = isId(handle.browserTabId) ? handle.browserTabId : undefined
    browserWindowId = isId(handle.browserWindowId) ? handle.browserWindowId : undefined
    if (reported === undefined || browserWindowId === undefined) {
      const identity = handle.getBrowserIdentity?.()
      if (reported === undefined && isId(identity?.browserTabId)) reported = identity.browserTabId
      if (browserWindowId === undefined && isId(identity?.browserWindowId)) browserWindowId = identity.browserWindowId
    }
  } catch {
    // A destroyed handle throws; treat as unreported.
  }
  if (reported === undefined) {
    recordDivergence(handle.id, null, 'missing')
    return { browserTabId: handle.id, browserWindowId: browserWindowId ?? null }
  }
  if (reported !== handle.id) {
    recordDivergence(handle.id, reported, 'mismatch')
  }
  return { browserTabId: reported, browserWindowId: browserWindowId ?? null }
}
