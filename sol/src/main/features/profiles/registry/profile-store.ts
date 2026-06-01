import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { app } from 'electron'

import type { ProfileStoreData } from './types'

const PROFILE_STORE_FILENAME = 'browser-shell-profiles.json'

function getProfileStorePath(): string {
  return join(app.getPath('userData'), PROFILE_STORE_FILENAME)
}

export function loadProfiles(): ProfileStoreData {
  const path = getProfileStorePath()

  try {
    const raw = readFileSync(path, 'utf8')
    const parsed = JSON.parse(raw) as Partial<ProfileStoreData> | null
    if (!parsed || !Array.isArray(parsed.profiles)) {
      return { version: 1, profiles: [] }
    }

    return {
      version: 1,
      profiles: parsed.profiles,
      defaultProfileId: typeof parsed.defaultProfileId === 'string' ? parsed.defaultProfileId : undefined,
    }
  } catch {
    return { version: 1, profiles: [] }
  }
}

export function saveProfiles(data: ProfileStoreData): void {
  const path = getProfileStorePath()
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
}
