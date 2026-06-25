const SIDEBAR_DRAG_DEBUG_ENDPOINT = 'http://127.0.0.1:7432/sidebar-drag'
const SIDEBAR_PINNED_GROUP_DEBUG_RUN_ID = 'pinned-group-drag-r1'
const SIDEBAR_DRAG_DEBUG_STORAGE_KEY = 'browser-shell:sidebar-drag-debug'
const LEGACY_PINNED_GROUP_DRAG_DEBUG_STORAGE_KEY = 'browser-shell:pinned-group-drag-debug'

// #region DEBUG
const SIDEBAR_EMPTY_GROUP_REORDER_DEBUG_RUN_ID = 'sidebar-empty-group-reorder-r1'
type SidebarEmptyGroupReorderHypothesisId = 'H1' | 'H2' | 'H3' | 'H4'
const TAB_RESTORE_DEBUG_RUN_ID = 'tab-restore-empty-folder-groups-r1'
type TabRestoreHypothesisId = 'H1' | 'H2' | 'H3' | 'H4'
// #endregion DEBUG

let sidebarDragDebugSeq = 0

type BrowserShellDebugLogWindow = Window & {
  browserShell?: {
    debugLog?: (payload: {
      runId: string
      hypothesisId: string
      location: string
      message: string
      data: Record<string, unknown>
    }) => Promise<boolean>
  }
}

export function isSidebarDragDebugEnabled(): boolean {
  if (!import.meta.env?.DEV) return false
  if (typeof window === 'undefined') return false
  if (import.meta.env?.VITE_SIDEBAR_DRAG_DEBUG === '1') return true
  try {
    return (
      window.localStorage.getItem(SIDEBAR_DRAG_DEBUG_STORAGE_KEY) === '1' ||
      window.sessionStorage.getItem(SIDEBAR_DRAG_DEBUG_STORAGE_KEY) === '1' ||
      window.localStorage.getItem(LEGACY_PINNED_GROUP_DRAG_DEBUG_STORAGE_KEY) === '1' ||
      window.sessionStorage.getItem(LEGACY_PINNED_GROUP_DRAG_DEBUG_STORAGE_KEY) === '1'
    )
  } catch {
    return false
  }
}

export function logSidebarDragDebug(event: string, data: Record<string, unknown> = {}): void {
  if (!isSidebarDragDebugEnabled()) return
  writeSidebarDragDebug(event, data)
}

export function logSidebarDragDebugAlways(event: string, data: Record<string, unknown> = {}): void {
  if (!import.meta.env?.DEV) return
  if (typeof window === 'undefined') return
  writeSidebarDragDebug(event, data)
}

// #region DEBUG
export function logSidebarEmptyGroupReorderDebug(
  hypothesisId: SidebarEmptyGroupReorderHypothesisId,
  event: string,
  data: Record<string, unknown> = {},
): void {
  if (!import.meta.env?.DEV) return
  if (typeof window === 'undefined') return
  const payload = {
    data,
    event,
    href: window.location.href,
    seq: ++sidebarDragDebugSeq,
    time: typeof performance === 'undefined' ? Date.now() : performance.now(),
    wallTime: new Date().toISOString(),
  }
  void (window as BrowserShellDebugLogWindow).browserShell?.debugLog?.({
    runId: SIDEBAR_EMPTY_GROUP_REORDER_DEBUG_RUN_ID,
    hypothesisId,
    location: event,
    message: `[DEBUG ${hypothesisId}] Sidebar empty folder group reorder debug event`,
    data: payload,
  }).catch(() => undefined)
}

export function logTabRestoreDebug(
  hypothesisId: TabRestoreHypothesisId,
  event: string,
  data: Record<string, unknown> = {},
): void {
  if (!import.meta.env?.DEV) return
  if (typeof window === 'undefined') return
  const payload = {
    data,
    event,
    href: window.location.href,
    seq: ++sidebarDragDebugSeq,
    time: typeof performance === 'undefined' ? Date.now() : performance.now(),
    wallTime: new Date().toISOString(),
  }
  void (window as BrowserShellDebugLogWindow).browserShell?.debugLog?.({
    runId: TAB_RESTORE_DEBUG_RUN_ID,
    hypothesisId,
    location: event,
    message: `[DEBUG ${hypothesisId}] Tab restore empty folder/project debug event`,
    data: payload,
  }).catch(() => undefined)
}
// #endregion DEBUG

function writeSidebarDragDebug(event: string, data: Record<string, unknown> = {}): void {
  const payload = {
    data,
    event,
    href: typeof window === 'undefined' ? null : window.location.href,
    seq: ++sidebarDragDebugSeq,
    time: typeof performance === 'undefined' ? Date.now() : performance.now(),
    wallTime: new Date().toISOString(),
  }

  void (window as BrowserShellDebugLogWindow).browserShell?.debugLog?.({
    runId: SIDEBAR_PINNED_GROUP_DEBUG_RUN_ID,
    hypothesisId: 'H1',
    location: event,
    message: 'Sidebar pinned group drag debug event',
    data: payload,
  }).catch(() => undefined)

  void fetch(SIDEBAR_DRAG_DEBUG_ENDPOINT, {
    body: JSON.stringify(payload),
    headers: { 'content-type': 'text/plain' },
    keepalive: true,
    method: 'POST',
  }).catch(() => undefined)
}
