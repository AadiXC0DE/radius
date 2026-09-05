type ShortcutDebugDetail = Record<string, unknown>

const SHORTCUT_DEBUG_URL = process.env.RADIUS_SHORTCUT_DEBUG_URL?.trim() || ''
const SHORTCUT_DEBUG_ENABLED = process.env.RADIUS_SHORTCUT_DEBUG === '1' || SHORTCUT_DEBUG_URL.length > 0
const DEBUG_SHORTCUT_IDS = new Set(['page.zoom-reset', 'page.zoom-in', 'page.zoom-out', 'sidebar.toggle'])

export function shouldLogShortcutDebug(id?: string | null): boolean {
  if (!SHORTCUT_DEBUG_ENABLED) return false
  return !id || DEBUG_SHORTCUT_IDS.has(id)
}

export function logShortcutDebug(stage: string, detail: ShortcutDebugDetail = {}): void {
  if (!SHORTCUT_DEBUG_ENABLED) return
  const event = {
    ts: new Date().toISOString(),
    process: 'main',
    stage,
    detail,
  }
  console.log(`[shortcut-debug] ${JSON.stringify(event)}`)

  if (!SHORTCUT_DEBUG_URL) return
  const post = globalThis.fetch
  if (typeof post !== 'function') return
  void post(SHORTCUT_DEBUG_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(event),
  }).catch(() => undefined)
}
