import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'
import { isProfileColorId } from '@shared/profiles/palette'

import { loadProfiles, saveProfiles } from './profile-store'
import type { ProfileStoreData } from './types'

export type ProfileRegistry = {
  listProfiles: () => BrowserShellProfileRecord[]
  getProfile: (profileId: string) => BrowserShellProfileRecord | null
  getDefaultProfileId: () => string | null
  upsertProfile: (profile: BrowserShellProfileRecord) => BrowserShellProfileRecord
  renameProfile: (profileId: string, name: string) => BrowserShellProfileRecord | null
  setProfileColor: (profileId: string, color: string) => BrowserShellProfileRecord | null
  setDefaultProfile: (profileId: string) => BrowserShellProfileRecord | null
  removeProfile: (profileId: string) => BrowserShellProfileRecord | null
  markOpened: (profileId: string, openedAtMs?: number) => BrowserShellProfileRecord | null
}

function sortProfiles(
  profiles: BrowserShellProfileRecord[],
  defaultProfileId: string | null,
): BrowserShellProfileRecord[] {
  return [...profiles].sort((a, b) => {
    if (a.id === defaultProfileId && b.id !== defaultProfileId) {
      return -1
    }
    if (b.id === defaultProfileId && a.id !== defaultProfileId) {
      return 1
    }
    return a.createdAtMs - b.createdAtMs
  })
}

function resolveDefaultProfileId(
  profiles: BrowserShellProfileRecord[],
  preferredDefaultProfileId?: string,
): string | null {
  if (preferredDefaultProfileId && profiles.some((profile) => profile.id === preferredDefaultProfileId)) {
    return preferredDefaultProfileId
  }

  if (profiles.some((profile) => profile.id === 'default')) {
    return 'default'
  }

  return profiles[0]?.id ?? null
}

export function createProfileRegistry(
  options: {
    initialData?: ProfileStoreData
    persist?: (data: ProfileStoreData) => void
  } = {},
): ProfileRegistry {
  const initialData = options.initialData ?? loadProfiles()
  let profiles = initialData.profiles.map((profile) => ({ ...profile }))
  let defaultProfileId = resolveDefaultProfileId(profiles, initialData.defaultProfileId)
  profiles = sortProfiles(profiles, defaultProfileId)

  const persist = () => {
    defaultProfileId = resolveDefaultProfileId(profiles, defaultProfileId ?? undefined)
    profiles = sortProfiles(profiles, defaultProfileId)
    ;(options.persist ?? saveProfiles)({
      version: 1,
      profiles,
      defaultProfileId: defaultProfileId ?? undefined,
    })
  }

  return {
    listProfiles() {
      return profiles.map((profile) => ({ ...profile }))
    },
    getProfile(profileId) {
      const profile = profiles.find((entry) => entry.id === profileId)
      return profile ? { ...profile } : null
    },
    getDefaultProfileId() {
      return defaultProfileId
    },
    upsertProfile(profile) {
      const existingIndex = profiles.findIndex((entry) => entry.id === profile.id)
      if (existingIndex >= 0) {
        profiles[existingIndex] = { ...profile }
      } else {
        profiles.push({ ...profile })
      }
      if (!defaultProfileId) {
        defaultProfileId = profile.id
      }
      persist()
      return { ...profile }
    },
    renameProfile(profileId, name) {
      const existing = profiles.find((entry) => entry.id === profileId)
      const trimmedName = name.trim()
      if (!existing || trimmedName.length === 0) {
        return null
      }

      return this.upsertProfile({
        ...existing,
        name: trimmedName,
      })
    },
    setProfileColor(profileId, color) {
      const existing = profiles.find((entry) => entry.id === profileId)
      if (!existing || !isProfileColorId(color)) {
        return null
      }

      if (existing.color === color) {
        return { ...existing }
      }

      return this.upsertProfile({
        ...existing,
        color,
      })
    },
    setDefaultProfile(profileId) {
      if (!profiles.some((entry) => entry.id === profileId)) {
        return null
      }

      defaultProfileId = profileId
      persist()
      return this.getProfile(profileId)
    },
    removeProfile(profileId) {
      const removed = profiles.find((entry) => entry.id === profileId) ?? null
      if (!removed) {
        return null
      }

      profiles = profiles.filter((entry) => entry.id !== profileId)
      if (defaultProfileId === profileId) {
        defaultProfileId = resolveDefaultProfileId(profiles)
      }
      persist()
      return { ...removed }
    },
    markOpened(profileId, openedAtMs = Date.now()) {
      const existing = profiles.find((entry) => entry.id === profileId)
      if (!existing) {
        return null
      }
      const next = {
        ...existing,
        lastOpenedAtMs: openedAtMs,
      }
      return this.upsertProfile(next)
    },
  }
}

let registrySingleton: ProfileRegistry | null = null

export function getProfileRegistry(): ProfileRegistry {
  if (!registrySingleton) {
    registrySingleton = createProfileRegistry()
  }
  return registrySingleton
}
