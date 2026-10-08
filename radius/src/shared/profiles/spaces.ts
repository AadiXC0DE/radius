import { isProfileColorId, type ProfileColorId } from './palette'

/** A Space owns presentation and window sessions, never a cookie partition. */
export interface BrowserShellSpace {
  id: string
  profileId: string
  name: string
  color: ProfileColorId
  createdAtMs: number
}

export interface CreateSpaceInput { profileId: string; name: string; color: ProfileColorId }

export function parseCreateSpaceInput(value: unknown): CreateSpaceInput | null {
  if (!value || typeof value !== 'object') return null
  const input = value as Record<string, unknown>
  if (typeof input.profileId !== 'string' || !input.profileId || input.profileId.length > 256
    || typeof input.name !== 'string' || !input.name.trim() || input.name.trim().length > 80
    || !isProfileColorId(input.color)) return null
  return { profileId: input.profileId, name: input.name.trim(), color: input.color }
}

export const SPACES_LIST_CHANNEL = 'browser-shell:spaces:list'
export const SPACE_CREATE_CHANNEL = 'browser-shell:spaces:create'
export const SPACE_SWITCH_CHANNEL = 'browser-shell:spaces:switch'
