const HORIZONTAL_STRIP_DEBUG_ENDPOINT = 'http://127.0.0.1:0/disabled'

export function shouldLogHorizontalStripDebug(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem('browser-shell:horizontal-strip-debug') !== '0'
  } catch {
    return true
  }
}

export function logHorizontalStripDebug(event: string, data: Record<string, unknown>) {
  if (!shouldLogHorizontalStripDebug()) return
  const payload = {
    data,
    event,
    timestamp: Date.now(),
  }
  void fetch(HORIZONTAL_STRIP_DEBUG_ENDPOINT, {
    body: JSON.stringify(payload),
    headers: { 'content-type': 'text/plain' },
    keepalive: true,
    method: 'POST',
  }).catch(() => {})
}
