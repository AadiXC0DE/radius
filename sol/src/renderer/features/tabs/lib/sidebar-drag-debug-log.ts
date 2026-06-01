const SIDEBAR_DRAG_DEBUG_ENDPOINT = 'http://127.0.0.1:7432/sidebar-drag'

let sidebarDragDebugSeq = 0

export function isSidebarDragDebugEnabled(): boolean {
  if (!import.meta.env.DEV) return false
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem('browser-shell:sidebar-drag-debug') === '1'
  } catch {
    return false
  }
}

export function logSidebarDragDebug(event: string, data: Record<string, unknown> = {}): void {
  if (!isSidebarDragDebugEnabled()) return

  const payload = {
    data,
    event,
    href: typeof window === 'undefined' ? null : window.location.href,
    seq: ++sidebarDragDebugSeq,
    time: typeof performance === 'undefined' ? Date.now() : performance.now(),
    wallTime: new Date().toISOString(),
  }

  void fetch(SIDEBAR_DRAG_DEBUG_ENDPOINT, {
    body: JSON.stringify(payload),
    headers: { 'content-type': 'text/plain' },
    keepalive: true,
    method: 'POST',
  }).catch(() => undefined)
}
