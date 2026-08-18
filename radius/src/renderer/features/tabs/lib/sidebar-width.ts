import { usesExpandedMacOSTitlebarSpacing } from '@shared/platform/macos-version'

export const DEFAULT_SIDEBAR_WIDTH_PX = 220
export const MIN_SIDEBAR_WIDTH_PX = 180
export const MAX_SIDEBAR_WIDTH_PX = 360
export const EXPANDED_MACOS_MIN_SIDEBAR_WIDTH_PX = 212

export const SIDEBAR_WIDTH_STORAGE_KEY = 'browser-shell:tabs-sidebar:width'

export function getMinimumSidebarWidth(macOSMajorVersion: number | null | undefined = null): number {
  return usesExpandedMacOSTitlebarSpacing(macOSMajorVersion)
    ? EXPANDED_MACOS_MIN_SIDEBAR_WIDTH_PX
    : MIN_SIDEBAR_WIDTH_PX
}

function normalizeMinimumSidebarWidth(minimumWidth: number): number {
  if (!Number.isFinite(minimumWidth)) return MIN_SIDEBAR_WIDTH_PX
  return Math.min(
    MAX_SIDEBAR_WIDTH_PX,
    Math.max(MIN_SIDEBAR_WIDTH_PX, Math.round(minimumWidth)),
  )
}

export function clampSidebarWidth(
  value: number,
  minimumWidth = MIN_SIDEBAR_WIDTH_PX,
): number {
  const normalizedMinimumWidth = normalizeMinimumSidebarWidth(minimumWidth)
  if (!Number.isFinite(value)) {
    return Math.max(DEFAULT_SIDEBAR_WIDTH_PX, normalizedMinimumWidth)
  }
  return Math.min(
    MAX_SIDEBAR_WIDTH_PX,
    Math.max(normalizedMinimumWidth, Math.round(value)),
  )
}

export function readPersistedSidebarWidth(minimumWidth = MIN_SIDEBAR_WIDTH_PX): number {
  if (typeof window === 'undefined') {
    return clampSidebarWidth(DEFAULT_SIDEBAR_WIDTH_PX, minimumWidth)
  }
  try {
    const raw = window.localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY)
    if (!raw) return clampSidebarWidth(DEFAULT_SIDEBAR_WIDTH_PX, minimumWidth)
    const parsed = Number(raw)
    if (!Number.isFinite(parsed)) {
      return clampSidebarWidth(DEFAULT_SIDEBAR_WIDTH_PX, minimumWidth)
    }
    return clampSidebarWidth(parsed, minimumWidth)
  } catch {
    return clampSidebarWidth(DEFAULT_SIDEBAR_WIDTH_PX, minimumWidth)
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
