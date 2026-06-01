import type * as React from 'react'

import { DEFAULT_PROFILE_COLOR_ID } from '@shared/profiles/palette'

// Tint variables applied to the outer .window-frame. The profile colour only
// washes the glass titlebar where tabs sit — the browser top bar, address
// bar, and content area stay on their neutral chrome tokens. We mix with
// `transparent` (not the opaque header-bar token) so the underlying macOS
// glass/vibrancy continues to show through and the tint reads as a soft
// translucent wash rather than a flat colour fill.
export const PROFILE_TINT_OPACITY_PCT = 35

// Graphite is intentionally a neutral dark grey, but progress/loader UI reads
// better as a clear accent — fall back to the palette's "blue" hex for it.
export const GRAPHITE_LOADER_FALLBACK = '#7DAFEF'

/**
 * Build the inline CSS variables applied to the outer `.window-frame`
 * element so the active profile's colour can wash the titlebar without
 * forking the chrome stylesheet.
 */
export function buildProfileFrameStyle(colorHex: string, colorId: string): React.CSSProperties {
  const loaderColor = colorId === DEFAULT_PROFILE_COLOR_ID ? GRAPHITE_LOADER_FALLBACK : colorHex
  if (colorId === DEFAULT_PROFILE_COLOR_ID) {
    return {
      ['--profile-color' as string]: colorHex,
      ['--profile-loader-color' as string]: loaderColor,
    }
  }
  return {
    ['--profile-color' as string]: colorHex,
    ['--profile-loader-color' as string]: loaderColor,
    ['--window-c-titlebar-background' as string]: `color-mix(in srgb, ${colorHex} ${PROFILE_TINT_OPACITY_PCT}%, transparent)`,
  }
}
