import { getProfileLoaderColor } from '../profiles/palette'

/**
 * Opaque sRGB equivalent of --chat-user-bubble-bg over --chat-canvas in
 * browser-shell.css. Native overlays must composite over the chat canvas,
 * not the arbitrary webpage behind the cursor. Covered against rendered CSS
 * for every profile color and light/dark/private appearance.
 */
export function chatBubbleColor(accentColor: string, dark: boolean, privateWindow = false): string {
  const foreground = privateWindow ? '#B9A7FF' : getProfileLoaderColor(accentColor)
  const background = privateWindow ? '#101016' : dark ? '#0F0F0F' : '#FCFCFB'
  const amount = privateWindow ? 0.18 : 0.24
  // Invalid/missing theme data must not produce an invalid native color.
  if (!/^#[0-9a-f]{6}$/i.test(foreground)) return background
  return '#' + [1, 3, 5].map(offset => Math.round(
    Number.parseInt(foreground.slice(offset, offset + 2), 16) * amount
    + Number.parseInt(background.slice(offset, offset + 2), 16) * (1 - amount),
  ).toString(16).padStart(2, '0')).join('').toUpperCase()
}
