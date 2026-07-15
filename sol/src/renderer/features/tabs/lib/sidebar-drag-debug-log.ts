import {
  enqueueRendererDebugLog,
  serializeRendererDebugPayload,
} from './renderer-debug-log-queue'

const SIDEBAR_DRAG_DEBUG_ENDPOINT = 'http://127.0.0.1:7432/sidebar-drag'
const SIDEBAR_PINNED_GROUP_DEBUG_RUN_ID = 'pinned-group-drag-r1'
const SIDEBAR_DRAG_DEBUG_STORAGE_KEY = 'browser-shell:sidebar-drag-debug'
const LEGACY_PINNED_GROUP_DRAG_DEBUG_STORAGE_KEY = 'browser-shell:pinned-group-drag-debug'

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

export function isSidebarDragDebugAlwaysEnabled(): boolean {
  if (!import.meta.env?.DEV) return false
  if (typeof window === 'undefined') return false
  return (
    import.meta.env?.VITE_SIDEBAR_DRAG_DEBUG_ALWAYS === '1' ||
    isSidebarDragDebugEnabled()
  )
}

export function logSidebarDragDebugAlways(event: string, data: Record<string, unknown> = {}): void {
  if (!isSidebarDragDebugAlwaysEnabled()) return
  writeSidebarDragDebug(event, data)
}

function writeSidebarDragDebug(event: string, data: Record<string, unknown> = {}): void {
  const payload = {
    data,
    event,
    href: typeof window === 'undefined' ? null : window.location.href,
    seq: ++sidebarDragDebugSeq,
    time: typeof performance === 'undefined' ? Date.now() : performance.now(),
    wallTime: new Date().toISOString(),
  }

  enqueueRendererDebugLog(() => {
    const serialized = serializeRendererDebugPayload(payload)
    if (!serialized) return

    try {
      const request = (window as BrowserShellDebugLogWindow).browserShell?.debugLog?.({
        runId: SIDEBAR_PINNED_GROUP_DEBUG_RUN_ID,
        hypothesisId: 'H1',
        location: event,
        message: 'Sidebar pinned group drag debug event',
        data: serialized.value as Record<string, unknown>,
      })
      void request?.catch(() => undefined)
    } catch {
      // IPC structured-clone failures must not escape into the drag commit.
    }

    try {
      void fetch(SIDEBAR_DRAG_DEBUG_ENDPOINT, {
        body: serialized.json,
        headers: { 'content-type': 'text/plain' },
        keepalive: true,
        method: 'POST',
      }).catch(() => undefined)
    } catch {
      // Debug transport failures are intentionally ignored.
    }
  })
}
