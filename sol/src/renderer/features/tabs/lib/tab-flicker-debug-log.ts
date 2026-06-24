const TAB_FLICKER_DEBUG_ENDPOINT =
  import.meta.env.VITE_SOL_TAB_FLICKER_DEBUG_URL?.trim() || 'http://127.0.0.1:7433/tab-flicker'
const TAB_FLICKER_DEBUG_STORAGE_KEY = 'browser-shell:tab-flicker-debug'

let tabFlickerDebugSeq = 0

function storageDebugEnabled(storage: Storage | undefined): boolean {
  if (!storage) return false
  try {
    return storage.getItem(TAB_FLICKER_DEBUG_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

export function isTabFlickerDebugEnabled(): boolean {
  if (!import.meta.env?.DEV) return false
  if (import.meta.env?.VITE_SOL_TAB_FLICKER_DEBUG === '1') return true
  if (import.meta.env?.VITE_SOL_TAB_FLICKER_DEBUG_URL?.trim()) return true
  if (typeof window === 'undefined') return false
  return storageDebugEnabled(window.localStorage) || storageDebugEnabled(window.sessionStorage)
}

export function logTabFlickerDebug(event: string, data: Record<string, unknown> = {}): void {
  if (!isTabFlickerDebugEnabled()) return

  const payload = {
    data,
    event,
    href: typeof window === 'undefined' ? null : window.location.href,
    seq: ++tabFlickerDebugSeq,
    time: typeof performance === 'undefined' ? Date.now() : performance.now(),
    wallTime: new Date().toISOString(),
  }

  console.info(`[tab-flicker-debug] ${JSON.stringify(payload)}`)

  void fetch(TAB_FLICKER_DEBUG_ENDPOINT, {
    body: JSON.stringify(payload),
    headers: { 'content-type': 'text/plain' },
    keepalive: true,
    method: 'POST',
  }).catch(() => undefined)
}
