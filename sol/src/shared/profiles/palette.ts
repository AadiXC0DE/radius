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

export const DEFAULT_PROFILE_COLOR_ID: ProfileColorId = 'graphite'

export function isProfileColorId(value: unknown): value is ProfileColorId {
  if (typeof value !== 'string') return false
  return PROFILE_COLOR_PALETTE.some((entry) => entry.id === value)
}

export function getProfileColorDefinition(id: ProfileColorId | string | undefined | null): ProfileColorDefinition {
  if (id && isProfileColorId(id)) {
    const match = PROFILE_COLOR_PALETTE.find((entry) => entry.id === id)
    if (match) return match
  }
  return PROFILE_COLOR_PALETTE[0]
}

// Stable per-profile color when none has been explicitly chosen.
// Keep the canonical "default" profile on graphite so a fresh install looks neutral.
export function pickDeterministicProfileColorId(profileId: string): ProfileColorId {
  if (profileId === 'default') {
    return DEFAULT_PROFILE_COLOR_ID
  }
  let hash = 0
  for (let i = 0; i < profileId.length; i += 1) {
    hash = (hash * 31 + profileId.charCodeAt(i)) | 0
  }
  const index = Math.abs(hash) % PROFILE_COLOR_PALETTE.length
  return PROFILE_COLOR_PALETTE[index].id
}

export function resolveProfileColor(
  profile: { id: string; color?: string | null } | null | undefined,
): ProfileColorDefinition {
  if (!profile) {
    return getProfileColorDefinition(DEFAULT_PROFILE_COLOR_ID)
  }
  if (profile.color && isProfileColorId(profile.color)) {
    return getProfileColorDefinition(profile.color)
  }
  return getProfileColorDefinition(pickDeterministicProfileColorId(profile.id))
}
