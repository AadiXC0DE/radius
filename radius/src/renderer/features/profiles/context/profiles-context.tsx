import React from 'react'

import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'

import {
  createProfile,
  getCurrentProfile,
  getCurrentProfileSync,
  listProfiles,
  onProfilesUpdated,
  openProfileWindow,
} from '@renderer/features/profiles/lib/profile-window-actions'

const PROFILE_REFRESH_TIMEOUT_MS = 8_000

type ProfilesContextValue = {
  ready: boolean
  currentProfile: BrowserShellProfileRecord | null
  profiles: BrowserShellProfileRecord[]
  refreshProfiles: () => Promise<void>
  openProfileWindow: (profileId: string) => Promise<void>
  createAndOpenProfile: (name?: string) => Promise<BrowserShellProfileRecord | null>
}

const ProfilesContext = React.createContext<ProfilesContextValue | undefined>(undefined)

function timeoutError(label: string): Error {
  return new Error(`${label} timed out after ${PROFILE_REFRESH_TIMEOUT_MS}ms`)
}

function withProfileTimeout<T>(label: string, promise: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      reject(timeoutError(label))
    }, PROFILE_REFRESH_TIMEOUT_MS)

    promise
      .then(resolve, reject)
      .finally(() => {
        window.clearTimeout(timeout)
      })
  })
}

function createDefaultProfileFallback(): BrowserShellProfileRecord {
  return {
    id: 'default',
    name: 'Default',
    avatar: '',
    partition: 'persist:profile-default',
    createdAtMs: 0,
    allowChromeHistory: true,
    allowChromeSettings: true,
    allowChromeWebUI: true,
  }
}

export function ProfilesProvider({ children }: { children: React.ReactNode }) {
  const initialProfile = React.useMemo(
    () => getCurrentProfileSync()?.profile ?? null,
    [],
  )
  const [ready, setReady] = React.useState(initialProfile !== null)
  const [currentProfile, setCurrentProfile] = React.useState<BrowserShellProfileRecord | null>(initialProfile)
  const [profiles, setProfiles] = React.useState<BrowserShellProfileRecord[]>(
    initialProfile ? [initialProfile] : [],
  )

  const refreshProfiles = React.useCallback(async () => {
    const [currentResult, profilesResult] = await Promise.allSettled([
      withProfileTimeout('getCurrentProfile', getCurrentProfile()),
      withProfileTimeout('listProfiles', listProfiles()),
    ])

    const nextProfiles = profilesResult.status === 'fulfilled'
      ? profilesResult.value
      : []
    const resolvedCurrentProfile = currentResult.status === 'fulfilled'
      ? currentResult.value.profile
      : null
    const nextCurrentProfile = resolvedCurrentProfile ??
      nextProfiles[0] ??
      (profilesResult.status === 'rejected' ? createDefaultProfileFallback() : null)
    const nextProfileList = nextProfiles.length > 0
      ? nextProfiles
      : nextCurrentProfile
        ? [nextCurrentProfile]
        : []

    if (currentResult.status === 'rejected' || profilesResult.status === 'rejected') {
      console.warn('[browser-shell:profiles] profile refresh completed with fallback', {
        currentError: currentResult.status === 'rejected' ? currentResult.reason : null,
        profilesError: profilesResult.status === 'rejected' ? profilesResult.reason : null,
        fallbackProfileId: nextCurrentProfile?.id ?? null,
      })
    }

    setCurrentProfile(nextCurrentProfile)
    setProfiles(nextProfileList)
    setReady(true)
  }, [])

  React.useEffect(() => {
    void refreshProfiles()
  }, [refreshProfiles])

  // The macOS native settings panel mutates profile state out of band (e.g.
  // changing a profile colour). Subscribe to the main-process push so the
  // accent tokens and profile list refresh without requiring a window switch.
  React.useEffect(() => {
    const unsubscribe = onProfilesUpdated(() => {
      void refreshProfiles()
    })
    return unsubscribe
  }, [refreshProfiles])

  const openProfileWindowForId = React.useCallback(
    async (profileId: string) => {
      await openProfileWindow(profileId)
      await refreshProfiles()
    },
    [refreshProfiles],
  )

  const createAndOpenProfile = React.useCallback(
    async (name?: string) => {
      const profile = await createProfile({ name })
      await openProfileWindow(profile.id)
      await refreshProfiles()
      return profile
    },
    [refreshProfiles],
  )

  const value = React.useMemo<ProfilesContextValue>(
    () => ({
      ready,
      currentProfile,
      profiles,
      refreshProfiles,
      openProfileWindow: openProfileWindowForId,
      createAndOpenProfile,
    }),
    [createAndOpenProfile, currentProfile, openProfileWindowForId, profiles, ready, refreshProfiles],
  )

  return <ProfilesContext.Provider value={value}>{children}</ProfilesContext.Provider>
}

export function useProfilesContext(): ProfilesContextValue {
  const ctx = React.useContext(ProfilesContext)
  if (!ctx) {
    throw new Error('useProfilesContext must be used within ProfilesProvider')
  }
  return ctx
}
