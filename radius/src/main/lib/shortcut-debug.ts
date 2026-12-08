type ShortcutDebugDetail = Record<string, unknown>

const SHORTCUT_DEBUG_ENABLED = process.env.RADIUS_SHORTCUT_DEBUG === '1'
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
}
