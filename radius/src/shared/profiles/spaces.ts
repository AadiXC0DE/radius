import { parseSpaceLook, type SpaceLook } from './space-look'
import { isProfileColorId, type ProfileColorId } from './palette'
import type { BrowserImportOrigin } from './import-origin'

/** A Space owns presentation and window sessions, never a cookie partition. */
export interface BrowserShellSpace {
  id: string
  profileId: string
  name: string
  color: ProfileColorId
  icon?: string
  look?: SpaceLook
  createdAtMs: number
  importOrigin?: BrowserImportOrigin
}

export interface CreateSpaceInput { profileId: string; name: string; color: ProfileColorId; look?: SpaceLook; icon?: string }

export function parseSpaceIcon(value: unknown): string | null {
  // An empty icon explicitly restores the Space's colored dot.
  if (value === '') return ''
  // eslint-disable-next-line no-control-regex -- rejects control characters in icon values
  if (typeof value !== 'string' || !value || value.length > 64 || /[\x00-\x1f\x7f]/.test(value)) return null
  if (/^symbol:[a-z][a-z0-9.]{0,55}$/.test(value)) return value
  return [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(value)].length === 1 ? value : null
}

export function parseCreateSpaceInput(value: unknown): CreateSpaceInput | null {
  if (!value || typeof value !== 'object') return null
  const input = value as Record<string, unknown>
  if (typeof input.profileId !== 'string' || !input.profileId || input.profileId.length > 256
    || typeof input.name !== 'string' || !input.name.trim() || input.name.trim().length > 80
    || !isProfileColorId(input.color)) return null
  const icon = input.icon === undefined ? undefined : parseSpaceIcon(input.icon)
  if (icon === null) return null
  const look = input.look === undefined ? undefined : parseSpaceLook(input.look)
  if (look === null) return null
  return { ...(icon ? { icon } : {}), ...(look ? { look } : {}), profileId: input.profileId, name: input.name.trim(), color: input.color }
}

export const SPACES_LIST_CHANNEL = 'browser-shell:spaces:list'
export const SPACE_CREATE_CHANNEL = 'browser-shell:spaces:create'
export const SPACE_SWITCH_CHANNEL = 'browser-shell:spaces:switch'
