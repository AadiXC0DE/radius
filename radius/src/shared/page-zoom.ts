export type PageZoomCommand = 'in' | 'out' | 'reset'

export const PAGE_ZOOM_INDICATOR_EVENT = 'browser-shell:page-zoom-indicator'

export type PageZoomIndicatorEventDetail = {
  sequence: number
  tabId: number
  command: PageZoomCommand
  zoomPercent: number
  occurredAtMs: number
}

export type PageZoomIndicatorState = Pick<
  PageZoomIndicatorEventDetail,
  'sequence' | 'command' | 'zoomPercent' | 'occurredAtMs'
>

export type PageZoomTarget = {
  /** Reset layout zoom and native pinch magnification together. */
  resetZoom?: () => void
  getZoomFactor?: () => number
  setZoomFactor?: (factor: number) => void
  getZoomLevel?: () => number
  setZoomLevel?: (level: number) => void
}

export const PAGE_ZOOM_FACTORS = [
  0.25,
  0.33,
  0.5,
  0.67,
  0.75,
  0.8,
  0.9,
  1,
  1.1,
  1.25,
  1.5,
  1.75,
  2,
  2.5,
  3,
  4,
  5,
] as const

const ZOOM_FACTOR_EPSILON = 0.001
const ELECTRON_ZOOM_BASE = 1.2

function normalizeZoomFactor(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 1
}

export function zoomLevelToFactor(level: number): number {
  return Math.pow(ELECTRON_ZOOM_BASE, Number.isFinite(level) ? level : 0)
}

export function zoomFactorToLevel(factor: number): number {
  return Math.log(normalizeZoomFactor(factor)) / Math.log(ELECTRON_ZOOM_BASE)
}

export function zoomFactorToPercent(factor: number): number {
  return Math.round(normalizeZoomFactor(factor) * 100)
}

export function nextPageZoomFactor(
  currentFactor: number,
  command: Exclude<PageZoomCommand, 'reset'>,
): number {
  const current = normalizeZoomFactor(currentFactor)

  if (command === 'in') {
    return PAGE_ZOOM_FACTORS.find((factor) => factor > current + ZOOM_FACTOR_EPSILON) ??
      PAGE_ZOOM_FACTORS[PAGE_ZOOM_FACTORS.length - 1]
  }

  for (let index = PAGE_ZOOM_FACTORS.length - 1; index >= 0; index -= 1) {
    const factor = PAGE_ZOOM_FACTORS[index]
    if (factor < current - ZOOM_FACTOR_EPSILON) return factor
  }
  return PAGE_ZOOM_FACTORS[0]
}

export function applyPageZoom(
  target: PageZoomTarget | null | undefined,
  command: PageZoomCommand,
): boolean {
  if (!target) return false

  if (command === 'reset') {
    if (target.resetZoom) {
      target.resetZoom()
      return true
    }
    if (target.setZoomFactor) {
      target.setZoomFactor(1)
      return true
    }
    if (target.setZoomLevel) {
      target.setZoomLevel(0)
      return true
    }
    return false
  }

  if (target.getZoomFactor && target.setZoomFactor) {
    target.setZoomFactor(nextPageZoomFactor(target.getZoomFactor(), command))
    return true
  }

  if (target.getZoomLevel && target.setZoomLevel) {
    const currentLevel = target.getZoomLevel()
    const nextFactor = nextPageZoomFactor(zoomLevelToFactor(currentLevel), command)
    target.setZoomLevel(zoomFactorToLevel(nextFactor))
    return true
  }

  return false
}
