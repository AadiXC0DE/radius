import React from 'react'

import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'
import { rendererProfilesStore } from '@renderer/features/profiles/state/renderer-profiles-store'

type ProfilesContextValue = {
  ready: boolean
  currentProfile: BrowserShellProfileRecord | null
  profiles: BrowserShellProfileRecord[]
  refreshProfiles: () => Promise<void>
  openProfileWindow: (profileId: string) => Promise<void>
  switchProfile: (profileId: string) => Promise<void>
  createAndOpenProfile: (name?: string) => Promise<BrowserShellProfileRecord | null>
}

const ProfilesContext = React.createContext<ProfilesContextValue | undefined>(undefined)

export function ProfilesProvider({ children }: { children: React.ReactNode }) {
  const snapshot = React.useSyncExternalStore(
    rendererProfilesStore.subscribe,
    rendererProfilesStore.getSnapshot,
    rendererProfilesStore.getSnapshot,
  )

  const value = React.useMemo<ProfilesContextValue>(
    () => ({
      ready: snapshot.ready,
      currentProfile: snapshot.currentProfile,
      profiles: [...snapshot.profiles],
      refreshProfiles: rendererProfilesStore.refreshProfiles,
      openProfileWindow: rendererProfilesStore.openProfileWindow,
      switchProfile: rendererProfilesStore.switchProfile,
      createAndOpenProfile: rendererProfilesStore.createAndOpenProfile,
    }),
    [snapshot],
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
