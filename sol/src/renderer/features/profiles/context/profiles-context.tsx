import React from 'react'

import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'

import {
  createProfile,
  getCurrentProfile,
  listProfiles,
  onProfilesUpdated,
  openProfileWindow,
} from '@renderer/features/profiles/lib/profile-window-actions'

type ProfilesContextValue = {
  ready: boolean
  currentProfile: BrowserShellProfileRecord | null
  profiles: BrowserShellProfileRecord[]
  refreshProfiles: () => Promise<void>
  openProfileWindow: (profileId: string) => Promise<void>
  createAndOpenProfile: (name?: string) => Promise<BrowserShellProfileRecord | null>
}

const ProfilesContext = React.createContext<ProfilesContextValue | undefined>(undefined)

export function ProfilesProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = React.useState(false)
  const [currentProfile, setCurrentProfile] = React.useState<BrowserShellProfileRecord | null>(null)
  const [profiles, setProfiles] = React.useState<BrowserShellProfileRecord[]>([])

  const refreshProfiles = React.useCallback(async () => {
    const [current, nextProfiles] = await Promise.all([getCurrentProfile(), listProfiles()])
    setCurrentProfile(current.profile)
    setProfiles(nextProfiles)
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
