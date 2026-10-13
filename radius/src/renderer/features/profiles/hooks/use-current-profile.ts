import * as React from 'react'

import { rendererProfilesStore } from '@renderer/features/profiles/state/renderer-profiles-store'

export function useCurrentProfile() {
  return React.useSyncExternalStore(
    rendererProfilesStore.subscribe,
    rendererProfilesStore.getSnapshot,
    rendererProfilesStore.getSnapshot,
  ).currentProfile
}
