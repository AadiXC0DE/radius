import { useProfilesContext } from '@renderer/features/profiles/context/profiles-context'

export function useCurrentProfile() {
  return useProfilesContext().currentProfile
}
