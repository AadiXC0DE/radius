import { getProfileColorDefinition } from './palette'

export interface SpaceLookColor { hex: string; x: number; y: number }
export interface SpaceLook {
  appearance: 'inherit' | 'light' | 'dark'
  colors: SpaceLookColor[]
  glass: boolean
  transparency: number
  grain: number
  shiftWithTabs: boolean
  takeSiteColor: boolean
  drawings: 'none' | 'browser' | 'life' | 'halloween'
}
const unit = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
export function parseSpaceLook(value: unknown): SpaceLook | null {
  if (!value || typeof value !== 'object') return null
  const look = value as Record<string, unknown>
  if (!['inherit', 'light', 'dark'].includes(look.appearance as string)
    || !Array.isArray(look.colors) || look.colors.length < 1 || look.colors.length > 3
    || !unit(look.transparency) || !unit(look.grain)
    || typeof look.glass !== 'boolean' || typeof look.shiftWithTabs !== 'boolean' || typeof look.takeSiteColor !== 'boolean'
    || !['none', 'browser', 'life', 'halloween'].includes(look.drawings as string)) return null
  const colors: SpaceLookColor[] = []
  for (const color of look.colors) {
    if (!color || typeof color.hex !== 'string' || !/^#[\da-f]{6}$/i.test(color.hex) || !unit(color.x) || !unit(color.y)) return null
    colors.push({ hex: color.hex.toUpperCase(), x: color.x, y: color.y })
  }
  return { appearance: look.appearance as SpaceLook['appearance'], colors, glass: look.glass,
    transparency: look.transparency, grain: look.grain, shiftWithTabs: look.shiftWithTabs,
    takeSiteColor: look.takeSiteColor, drawings: look.drawings as SpaceLook['drawings'] }
}
export function defaultSpaceLook(color?: string): SpaceLook {
  return { appearance: 'inherit', colors: [{ hex: getProfileColorDefinition(color).hex, x: 0.38, y: 0.25 }],
    glass: true, transparency: 1, grain: 0.05, shiftWithTabs: false, takeSiteColor: false, drawings: 'none' }
}
export function spaceLookAccent(look: SpaceLook): string { return look.colors[0].hex }
