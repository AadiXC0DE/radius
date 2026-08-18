import { persistInternalPageAppearance } from '@renderer/lib/internal-pages/theme'

export const DEFAULT_HALO_HEX = '#7BD3A0'

export function hexToRgbTriplet(hex: string): string {
  const match = /^#?([\da-f]{3}|[\da-f]{6})$/i.exec(hex.trim())
  if (!match) return '123, 211, 160'
  let body = match[1]
  if (body.length === 3) {
    body = body.split('').map((ch) => ch + ch).join('')
  }
  const r = parseInt(body.slice(0, 2), 16)
  const g = parseInt(body.slice(2, 4), 16)
  const b = parseInt(body.slice(4, 6), 16)
  return `${r}, ${g}, ${b}`
}

export function applyNewTabAccent(colorHex: string | undefined): void {
  const triplet = hexToRgbTriplet(colorHex || DEFAULT_HALO_HEX)
  document.documentElement.style.setProperty('--newtab-halo-rgb', triplet)
  persistInternalPageAppearance({ colorHex: colorHex || DEFAULT_HALO_HEX })
}
