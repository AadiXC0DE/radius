import { isConfigRecord } from '@shared/actions/contracts'
import { getRadiusConfig } from './radius-config'

type Preferences = { enabled: boolean; blockAds: boolean; blockTrackers: boolean; blockCookieBanners: boolean }
type NativeSession = {
  getContentBlockingPrefs?: () => Partial<Preferences>
  setContentBlockingPrefs?: (prefs: Partial<Preferences>) => boolean
}
const keys = { enabled: 'enabled', blockAds: 'block_ads', blockTrackers: 'block_trackers', blockCookieBanners: 'block_cookie_banners' } as const
const defaults: Preferences = { enabled: false, blockAds: true, blockTrackers: true, blockCookieBanners: true }

/** Chromium retains the applied runtime prefs; config.toml owns the user's
 * choices. Import native choices once before applying declarative defaults. */
export function applyConfiguredContentBlocking(profileId: string, session: NativeSession): void {
  if (!session.getContentBlockingPrefs || !session.setContentBlockingPrefs) return
  const file = getRadiusConfig()
  let config = file.read()
  if (file.diagnostic) return
  const migration = isConfigRecord(config.migration) ? config.migration : {}
  const imported = Array.isArray(migration.native_profiles) ? migration.native_profiles : []
  const native = session.getContentBlockingPrefs()
  if (!imported.includes(profileId) && !file.diagnostic) {
    const profiles = isConfigRecord(config.profiles) ? config.profiles : {}
    const profile = isConfigRecord(profiles[profileId]) ? profiles[profileId] : {}
    const changes: Array<{ path: string[]; value: unknown }> = []
    if (!isConfigRecord(profile) || !isConfigRecord(profile.content_blocking)) {
      for (const [field, key] of Object.entries(keys)) changes.push({ path: ['profiles', profileId, 'content_blocking', key], value: native[field as keyof Preferences] ?? defaults[field as keyof Preferences] })
    }
    changes.push({ path: ['migration', 'native_profiles'], value: [...imported, profileId] })
    file.update(changes)
    config = file.read()
  }
  const profiles = isConfigRecord(config.profiles) ? config.profiles : {}
  const profile = isConfigRecord(profiles[profileId]) ? profiles[profileId] : {}
  const values = isConfigRecord(profile) && isConfigRecord(profile.content_blocking) ? profile.content_blocking : {}
  const prefs = { ...defaults }
  for (const [field, key] of Object.entries(keys)) if (isConfigRecord(values) && typeof values[key] === 'boolean') prefs[field as keyof Preferences] = values[key]
  if (Object.entries(prefs).some(([key, value]) => native[key as keyof Preferences] !== value)) session.setContentBlockingPrefs(prefs)
}

export function setConfiguredContentBlocking(profileId: string, session: NativeSession, patch: Partial<Preferences>): void {
  applyConfiguredContentBlocking(profileId, session)
  getRadiusConfig().update(Object.entries(patch).map(([field, value]) => ({
    path: ['profiles', profileId, 'content_blocking', keys[field as keyof Preferences]], value,
  })))
  session.setContentBlockingPrefs?.(patch)
}
