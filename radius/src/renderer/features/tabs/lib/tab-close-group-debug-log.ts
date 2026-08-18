// #region DEBUG
const TAB_CLOSE_GROUP_DEBUG_ENDPOINT =
  import.meta.env.VITE_RADIUS_TAB_CLOSE_GROUP_DEBUG_URL?.trim() ||
  'http://127.0.0.1:7434/tab-close-group'
const TAB_CLOSE_GROUP_DEBUG_RUN_ID = 'tab-close-group-r1'
const TAB_CLOSE_GROUP_DEBUG_STORAGE_KEY = 'browser-shell:tab-close-group-debug'

let tabCloseGroupDebugSeq = 0

function storageDebugEnabled(storage: Storage | undefined): boolean {
  if (!storage) return false
  try {
    return storage.getItem(TAB_CLOSE_GROUP_DEBUG_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

export function isTabCloseGroupDebugEnabled(): boolean {
  if (!import.meta.env?.DEV) return false
  if (import.meta.env?.VITE_RADIUS_TAB_CLOSE_GROUP_DEBUG === '1') return true
  if (import.meta.env?.VITE_RADIUS_TAB_CLOSE_GROUP_DEBUG_URL?.trim()) return true
  if (typeof window === 'undefined') return false
  return storageDebugEnabled(window.localStorage) || storageDebugEnabled(window.sessionStorage)
}

export function logTabCloseGroupDebug(
  hypothesisId: string,
  event: string,
  data: Record<string, unknown> = {},
): void {
  if (!isTabCloseGroupDebugEnabled()) return

  const payload = {
    data,
    event,
    href: typeof window === 'undefined' ? null : window.location.href,
    seq: ++tabCloseGroupDebugSeq,
    time: typeof performance === 'undefined' ? Date.now() : performance.now(),
    wallTime: new Date().toISOString(),
  }

  if (typeof window !== 'undefined') {
    void window.browserShell?.debugLog?.({
      runId: TAB_CLOSE_GROUP_DEBUG_RUN_ID,
      hypothesisId,
      location: `tabs.close-group.${event}`,
      message: 'Tab close split group debug event',
      data: payload,
    }).catch(() => undefined)
  }

  void fetch(TAB_CLOSE_GROUP_DEBUG_ENDPOINT, {
    body: JSON.stringify({
      hypothesisId,
      ...payload,
    }),
    headers: { 'content-type': 'text/plain' },
    keepalive: true,
    method: 'POST',
  }).catch(() => undefined)
}
// #endregion DEBUG
