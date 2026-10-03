import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'
import { isConfigRecord } from '@shared/actions/contracts'
import { getRadiusConfig } from './radius-config'

export const PROFILE_PREFERENCE_FIELDS = {
  name: 'name', avatar: 'avatar', color: 'color', searchProvider: 'search_provider',
  passwordSavePromptsEnabled: 'password_save_prompts_enabled', extensionAccess: 'extension_access',
} as const

export function configuredDefaultProfile(fallback: string | null): string | null {
  const browser = getRadiusConfig().read().browser
  return isConfigRecord(browser) && typeof browser.default_profile === 'string' ? browser.default_profile : fallback
}

export function configuredProfile(profile: BrowserShellProfileRecord): BrowserShellProfileRecord {
  if (profile.offTheRecord) return { ...profile }
  const profiles = getRadiusConfig().read().profiles
  const preferences = isConfigRecord(profiles) && isConfigRecord(profiles[profile.id]) ? profiles[profile.id] : {}
  const next: BrowserShellProfileRecord = { ...profile, name: 'Profile', avatar: '', color: undefined,
    searchProvider: undefined, passwordSavePromptsEnabled: undefined, extensionAccess: undefined }
  for (const [field, key] of Object.entries(PROFILE_PREFERENCE_FIELDS)) {
    if (isConfigRecord(preferences) && Object.hasOwn(preferences, key)) Object.assign(next, { [field]: preferences[key] })
  }
  next.name ||= 'Profile'
  next.avatar ??= ''
  return next
}

export function writeProfilePreferences(profiles: BrowserShellProfileRecord[], defaultProfileId?: string): void {
  const changes: Array<{ path: string[]; value: unknown }> = []
  for (const profile of profiles) {
    if (profile.offTheRecord) continue
    for (const [field, key] of Object.entries(PROFILE_PREFERENCE_FIELDS)) {
      changes.push({ path: ['profiles', profile.id, key], value: profile[field as keyof typeof PROFILE_PREFERENCE_FIELDS] })
    }
  }
  changes.push({ path: ['browser', 'default_profile'], value: defaultProfileId })
  getRadiusConfig().update(changes)
}
