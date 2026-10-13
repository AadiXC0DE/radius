import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { app } from 'electron'

import { writeJsonAtomic } from '@main/lib/encoding/safe-utf8'
import type { ProfileStoreData } from './types'
import { configuredProfile, PROFILE_PREFERENCE_FIELDS, writeProfilePreferences } from '@main/features/settings/profile-config'
import { getRadiusConfig } from '@main/features/settings/radius-config'
import { isConfigRecord } from '@shared/actions/contracts'

const PROFILE_STORE_FILENAME = 'browser-shell-profiles.json'

function getProfileStorePath(): string {
  return join(app.getPath('userData'), PROFILE_STORE_FILENAME)
}

export function loadProfiles(): ProfileStoreData {
  const config = getRadiusConfig().read()
  const path = getProfileStorePath()

  try {
    const raw = readFileSync(path, 'utf8')
    const parsed = JSON.parse(raw) as Partial<ProfileStoreData> | null
    if (!parsed || !Array.isArray(parsed.profiles)) {
      return { version: 1, profiles: [] }
    }

    return {
      version: 1,
      profiles: parsed.profiles.map(configuredProfile),
      defaultProfileId: isConfigRecord(config.browser) && typeof config.browser.default_profile === 'string'
        ? config.browser.default_profile : typeof parsed.defaultProfileId === 'string' ? parsed.defaultProfileId : undefined,
    }
  } catch {
    return { version: 1, profiles: [] }
  }
}

export function saveProfiles(data: ProfileStoreData): void {
  writeProfilePreferences(data.profiles, data.defaultProfileId)
  saveProfileRuntimeState(data)
}

/** Runtime metadata changes must not reparse or synchronize user preferences. */
export function saveProfileRuntimeState(data: ProfileStoreData): void {
  const path = getProfileStorePath()
  const profiles = data.profiles.map(profile => Object.fromEntries(
    Object.entries(profile).filter(([key]) => !Object.hasOwn(PROFILE_PREFERENCE_FIELDS, key)),
  ))
  writeJsonAtomic(path, { version: data.version, profiles }, { space: 2 })
}
