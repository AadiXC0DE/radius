import type { BrowserShortcutId } from '@shared/shortcuts/contracts'

type ShortcutDebugDetail = Record<string, unknown>

const SHORTCUT_DEBUG_URL = import.meta.env?.VITE_RADIUS_SHORTCUT_DEBUG_URL?.trim() || ''
const SHORTCUT_DEBUG_ENABLED = import.meta.env?.VITE_RADIUS_SHORTCUT_DEBUG === '1' || SHORTCUT_DEBUG_URL.length > 0
const DEBUG_SHORTCUT_IDS = new Set<BrowserShortcutId>(['page.zoom-reset', 'page.zoom-in', 'page.zoom-out', 'sidebar.toggle'])

export function shouldLogShortcutDebug(id?: string | null): boolean {
  if (!SHORTCUT_DEBUG_ENABLED) return false
  return !id || DEBUG_SHORTCUT_IDS.has(id as BrowserShortcutId)
}

export function shouldLogShortcutAcceleratorDebug(accelerator?: string | null): boolean {
  if (!SHORTCUT_DEBUG_ENABLED || !accelerator) return false
  return /(?:^|\+)(?:0|s)$/i.test(accelerator) ||
    /(?:plus|minus|=|-)/i.test(accelerator)
}

export function logShortcutDebug(stage: string, detail: ShortcutDebugDetail = {}): void {
  if (!SHORTCUT_DEBUG_ENABLED) return
  const event = {
    ts: new Date().toISOString(),
    process: 'renderer',
    stage,
    detail,
  }
  console.log(`[shortcut-debug] ${JSON.stringify(event)}`)

  if (!SHORTCUT_DEBUG_URL) return
  if (typeof navigator.sendBeacon === 'function') {
    try {
      const sent = navigator.sendBeacon(
        SHORTCUT_DEBUG_URL,
        new Blob([JSON.stringify(event)], { type: 'application/json' }),
      )
      if (sent) return
    } catch {
      // Fall through to fetch.
    }
  }
  void fetch(SHORTCUT_DEBUG_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(event),
    keepalive: true,
  }).catch(() => undefined)
}
