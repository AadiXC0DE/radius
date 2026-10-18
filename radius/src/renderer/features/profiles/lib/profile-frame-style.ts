import type * as React from 'react'
import { getProfileLoaderColor } from '@shared/profiles/palette'

// Graphite is intentionally a neutral dark grey, but progress/loader UI reads
// better as a clear accent — fall back to the palette's "blue" hex for it.
const GRAPHITE_PROFILE_COLOR_ID = 'graphite'
export const GRAPHITE_LOADER_FALLBACK = getProfileLoaderColor('', GRAPHITE_PROFILE_COLOR_ID)
export const GRAPHITE_GLASS_TINT_COLOR = '#D7D9E1'
export const GRAPHITE_GLASS_TINT_STRENGTH = '22%'
export const PROFILE_GLASS_TINT_STRENGTH = '30%'

/**
 * Build the inline CSS variables applied to the outer `.window-frame`.
 * Profile colour is exposed as a stable token; the stylesheet can use it for
 * subtle glass tinting without replacing the glass background material.
 */
export function buildProfileFrameStyle(colorHex: string, colorId: string): React.CSSProperties {
  const loaderColor = getProfileLoaderColor(colorHex, colorId)
  const glassColor = colorId === GRAPHITE_PROFILE_COLOR_ID ? GRAPHITE_GLASS_TINT_COLOR : colorHex
  const glassTintStrength = colorId === GRAPHITE_PROFILE_COLOR_ID
    ? GRAPHITE_GLASS_TINT_STRENGTH
    : PROFILE_GLASS_TINT_STRENGTH

  return {
    ['--profile-color' as string]: colorHex,
    ['--profile-loader-color' as string]: loaderColor,
    ['--profile-glass-color' as string]: glassColor,
    ['--profile-glass-tint-strength' as string]: glassTintStrength,
  }
}
