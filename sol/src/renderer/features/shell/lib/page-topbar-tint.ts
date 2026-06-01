export type PageTopBarTint = {
  color: string
  background: string
  borderColor: string
  bookmarksBackground: string
  bookmarksBorderColor: string
  foregroundColor: string
  mutedForegroundColor: string
  disabledForegroundColor: string
  hoverBackground: string
  surfaceInput: string
  surfaceInputHover: string
}

const TINT_ELIGIBLE_PROTOCOLS = new Set(['http:', 'https:', 'file:'])

export function normalizePageThemeColor(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  const shortHex = /^#([0-9a-fA-F]{3})$/.exec(trimmed)
  if (shortHex) {
    return `#${shortHex[1]
      .split('')
      .map((part) => `${part}${part}`)
      .join('')
      .toLowerCase()}`
  }
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return trimmed.toLowerCase()
  }
  return null
}

export function isPageTopBarTintEligibleUrl(url: string | null | undefined): boolean {
  const value = url?.trim()
  if (!value) return false
  try {
    return TINT_ELIGIBLE_PROTOCOLS.has(new URL(value).protocol)
  } catch {
    return false
  }
}

function hexComponent(value: string, start: number): number {
  return Number.parseInt(value.slice(start, start + 2), 16)
}

function isDarkColor(color: string): boolean {
  const red = hexComponent(color, 1)
  const green = hexComponent(color, 3)
  const blue = hexComponent(color, 5)
  const luminance = (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255
  return luminance < 0.46
}

export function resolvePageTopBarTint(
  themeColor: unknown,
  url: string | null | undefined,
): PageTopBarTint | null {
  const color = normalizePageThemeColor(themeColor)
  if (!color || !isPageTopBarTintEligibleUrl(url)) return null

  const dark = isDarkColor(color)
  const foregroundColor = dark ? 'rgba(255, 255, 255, 0.94)' : 'rgba(0, 0, 0, 0.84)'
  const mutedForegroundColor = dark ? 'rgba(255, 255, 255, 0.74)' : 'rgba(0, 0, 0, 0.58)'
  const disabledForegroundColor = dark ? 'rgba(255, 255, 255, 0.34)' : 'rgba(0, 0, 0, 0.28)'
  const hoverBackground = dark ? 'rgba(255, 255, 255, 0.13)' : 'rgba(0, 0, 0, 0.07)'

  return {
    color,
    background: `color-mix(in srgb, ${color} 92%, var(--theme-surface-chrome))`,
    borderColor: `color-mix(in srgb, ${color} 68%, var(--theme-border-subtle))`,
    bookmarksBackground: `color-mix(in srgb, ${color} 88%, var(--theme-surface-chrome))`,
    bookmarksBorderColor: `color-mix(in srgb, ${color} 72%, var(--theme-border-subtle))`,
    foregroundColor,
    mutedForegroundColor,
    disabledForegroundColor,
    hoverBackground,
    surfaceInput: `color-mix(in srgb, ${color} 86%, ${foregroundColor} 14%)`,
    surfaceInputHover: `color-mix(in srgb, ${color} 78%, ${foregroundColor} 22%)`,
  }
}
