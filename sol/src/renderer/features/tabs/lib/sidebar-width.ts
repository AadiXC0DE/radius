export const DEFAULT_SIDEBAR_WIDTH_PX = 220
export const MIN_SIDEBAR_WIDTH_PX = 180
export const MAX_SIDEBAR_WIDTH_PX = 360

export const SIDEBAR_WIDTH_STORAGE_KEY = 'browser-shell:tabs-sidebar:width'

export function clampSidebarWidth(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_SIDEBAR_WIDTH_PX
  return Math.min(MAX_SIDEBAR_WIDTH_PX, Math.max(MIN_SIDEBAR_WIDTH_PX, Math.round(value)))
}

export function readPersistedSidebarWidth(): number {
  if (typeof window === 'undefined') return DEFAULT_SIDEBAR_WIDTH_PX
  try {
    const raw = window.localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY)
    if (!raw) return DEFAULT_SIDEBAR_WIDTH_PX
    const parsed = Number(raw)
    if (!Number.isFinite(parsed)) return DEFAULT_SIDEBAR_WIDTH_PX
    return clampSidebarWidth(parsed)
  } catch {
    return DEFAULT_SIDEBAR_WIDTH_PX
  }
}

export function writePersistedSidebarWidth(value: number): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(value))
  } catch {
    /* localStorage may be disabled in some contexts; non-fatal. */
  }
}
