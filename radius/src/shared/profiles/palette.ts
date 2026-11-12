export type ProfileColorId =
  | 'graphite'
  | 'green'
  | 'blue'
  | 'purple'
  | 'amber'
  | 'pink'
  | 'crimson'
  | 'orange'

export type ProfileColorDefinition = {
  id: ProfileColorId
  hex: string
  label: string
  isSpaceColor?: boolean
}

export const PROFILE_COLOR_PALETTE: readonly ProfileColorDefinition[] = [
  { id: 'graphite', hex: '#54545C', label: 'Graphite' },
  { id: 'green', hex: '#7BD3A0', label: 'Green' },
  { id: 'blue', hex: '#7DAFEF', label: 'Blue' },
  { id: 'purple', hex: '#AC97E8', label: 'Purple' },
  { id: 'amber', hex: '#ECC668', label: 'Amber' },
  { id: 'pink', hex: '#E89BC0', label: 'Pink' },
  { id: 'crimson', hex: '#DC8E92', label: 'Crimson' },
  { id: 'orange', hex: '#EC9A7C', label: 'Orange' },
] as const

export const DEFAULT_PROFILE_COLOR_ID: ProfileColorId = 'blue'

export function isProfileColorId(value: unknown): value is ProfileColorId {
  if (typeof value !== 'string') return false
  return PROFILE_COLOR_PALETTE.some((entry) => entry.id === value)
}

export function getProfileColorDefinition(id: ProfileColorId | string | undefined | null): ProfileColorDefinition {
  if (id && isProfileColorId(id)) {
    const match = PROFILE_COLOR_PALETTE.find((entry) => entry.id === id)
    if (match) return match
  }
  return PROFILE_COLOR_PALETTE.find((entry) => entry.id === DEFAULT_PROFILE_COLOR_ID) ?? PROFILE_COLOR_PALETTE[0]
}

/** Graphite keeps the blue send/progress accent used by chat. */
export function getProfileLoaderColor(colorHex: string, colorId?: string): string {
  const id = colorId ?? PROFILE_COLOR_PALETTE.find(color => color.hex.toLowerCase() === colorHex.toLowerCase())?.id
  return id === 'graphite' ? getProfileColorDefinition('blue').hex : colorHex
}

export function resolveProfileColor(
  profile: { id: string; color?: string | null; spaceColorHex?: string } | null | undefined,
): ProfileColorDefinition {
  if (!profile) {
    return getProfileColorDefinition(DEFAULT_PROFILE_COLOR_ID)
  }
  if (profile.spaceColorHex && /^#[0-9a-f]{6}$/i.test(profile.spaceColorHex)) {
    return { ...getProfileColorDefinition(profile.color), hex: profile.spaceColorHex, isSpaceColor: true }
  }
  if (profile.color && isProfileColorId(profile.color)) {
    return getProfileColorDefinition(profile.color)
  }
  return getProfileColorDefinition(DEFAULT_PROFILE_COLOR_ID)
}
