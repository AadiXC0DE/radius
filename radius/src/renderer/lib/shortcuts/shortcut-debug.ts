import type { BrowserShortcutId } from '@shared/shortcuts/contracts'

type ShortcutDebugDetail = Record<string, unknown>

const shortcutDebugEnvironment = (
  import.meta as ImportMeta & {
    env?: Record<string, string | boolean | undefined>
  }
).env
const SHORTCUT_DEBUG_ENABLED =
  shortcutDebugEnvironment?.DEV === true
  && shortcutDebugEnvironment?.VITE_RADIUS_SHORTCUT_DEBUG === '1'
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
}
