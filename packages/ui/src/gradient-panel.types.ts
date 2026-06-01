import type { GradientStopData, GradientType } from './color-picker.types'

export interface GradientStop {
  id: string
  position: number
  color: string
  opacity: number
}

export interface GradientTypeOption {
  value: GradientType
  label: string
}

export interface GradientPanelProps {
  stops?: GradientStop[]
  gradientType?: GradientType
  onStopsChange?: (stops: GradientStop[]) => void
  onStopsChangeEnd?: (stops: GradientStop[]) => void
  onGradientTypeChange?: (type: GradientType) => void
}

export const DEFAULT_GRADIENT_STOPS: GradientStop[] = [
  { id: '1', position: 0, color: '#FFFFFF', opacity: 100 },
  { id: '2', position: 100, color: '#999999', opacity: 100 },
]

export const GRADIENT_TYPE_OPTIONS: GradientTypeOption[] = [
  { value: 'linear', label: 'Linear' },
  { value: 'radial', label: 'Radial' },
  { value: 'angular', label: 'Angular' },
  { value: 'diamond', label: 'Diamond' },
]

export const COLOR_PICKER_DIMENSIONS = {
  width: 245,
  height: 430,
  gap: 4,
  viewportPadding: 8,
} as const

export function findLargestGapPosition(stops: GradientStop[]): number {
  if (stops.length < 2) return 50
  const sortedStops = [...stops].sort((a, b) => a.position - b.position)
  let maxGap = 0
  let gapStart = 0
  for (let idx = 0; idx < sortedStops.length - 1; idx += 1) {
    const gap = sortedStops[idx + 1].position - sortedStops[idx].position
    if (gap > maxGap) {
      maxGap = gap
      gapStart = sortedStops[idx].position
    }
  }
  return Math.round(gapStart + maxGap / 2)
}

function hexToRgba(hex: string, opacity: number = 100): string {
  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex)
  if (!result) return hex
  const r = parseInt(result[1], 16)
  const g = parseInt(result[2], 16)
  const b = parseInt(result[3], 16)
  return `rgba(${r}, ${g}, ${b}, ${opacity / 100})`
}

export function generateGradientString(stops: GradientStop[]): string {
  const sortedStops = [...stops].sort((a, b) => a.position - b.position)
  return sortedStops.map((stop) => `${hexToRgba(stop.color, stop.opacity)} ${stop.position}%`).join(', ')
}

export function calculateGradientPickerPosition(
  anchorRect: DOMRect,
  containerRect?: DOMRect
): { top: number; left: number } {
  const { width, height, gap, viewportPadding } = COLOR_PICKER_DIMENSIONS
  const horizontalRef = containerRect || anchorRect
  let left = horizontalRef.left - width - gap
  let top = anchorRect.top - height / 2 + anchorRect.height / 2
  if (left < viewportPadding) {
    left = horizontalRef.right + gap
  }
  if (top < viewportPadding) {
    top = viewportPadding
  }
  if (top + height > window.innerHeight - viewportPadding) {
    top = window.innerHeight - height - viewportPadding
  }
  return { top, left }
}

export type { GradientStopData, GradientType }
