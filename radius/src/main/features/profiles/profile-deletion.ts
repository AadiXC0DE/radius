type Profile = { id: string; name: string }
type Space = { id: string; profileId: string }

export interface ProfileDeletionHost<W> {
  profiles(): readonly Profile[]
  spaces(): readonly Space[]
  /** Exclude the reviewed Spaces from prewarming and serialize deletions. */
  begin(spaceIds: readonly string[]): () => void
  createFallback(profile: Profile): Space
  /** Select a surviving Space on each affected physical surface before close. */
  prepareFallback(profileId: string, space: Space): Promise<void>
  windows(profileId: string): readonly W[]
  closeMember(window: W): Promise<boolean>
  removeSpaces(profileId: string, expectedIds: readonly string[]): void
  removeProfile(profileId: string): void
  cleanup(profileId: string, spaceIds: readonly string[]): void
}

/** The native confirmation has already accepted the clicked Profile. Keep its
 * identity/Spaces valid until native member closes accept. Never close a whole
 * browser surface, force a beforeunload, or publish dangling profile references.
 * Native closes already accepted are not undone if a later window vetoes.
 */
export async function deleteProfileAndSpaces<W>(profileId: string, host: ProfileDeletionHost<W>): Promise<string> {
  const profiles = host.profiles()
  if (profiles.length <= 1) throw new Error('At least one profile must remain.')
  if (!profiles.some(profile => profile.id === profileId)) throw new Error('Unable to find that profile.')
  const remainingProfiles = profiles.filter(profile => profile.id !== profileId)
  const spaces = host.spaces()
  const ownedIds = spaces.filter(space => space.profileId === profileId).map(space => space.id).sort()
  const release = host.begin(ownedIds)
  try {
    const fallback = spaces.find(space => remainingProfiles.some(profile => profile.id === space.profileId))
      ?? host.createFallback(remainingProfiles[0])
    const revalidate = () => {
      const currentProfiles = host.profiles()
      if (currentProfiles.length <= 1) throw new Error('At least one profile must remain.')
      if (!currentProfiles.some(profile => profile.id === profileId)
        || !currentProfiles.some(profile => profile.id === fallback.profileId)) throw new Error('Profiles changed during deletion. Try again.')
      const currentSpaces = host.spaces()
      if (!currentSpaces.some(space => space.id === fallback.id && space.profileId === fallback.profileId)) {
        throw new Error('The remaining Space changed during deletion. Try again.')
      }
      const currentIds = currentSpaces.filter(space => space.profileId === profileId).map(space => space.id).sort()
      if (currentIds.length !== ownedIds.length || currentIds.some((id, i) => id !== ownedIds[i])) {
        throw new Error('The Profile’s Spaces changed during deletion. Review them and try again.')
      }
    }
    await host.prepareFallback(profileId, fallback)
    revalidate()
    for (const window of host.windows(profileId)) {
      if (!await host.closeMember(window)) return profileId
      revalidate()
    }
    if (host.windows(profileId).length) throw new Error('The Profile’s windows changed during deletion. Try again.')
    // No async gap between final validation and the catalog/profile writes.
    // Space persistence goes first: a profile-save failure leaves an empty
    // Profile, never orphaned Spaces pointing to a removed sign-in identity.
    host.removeSpaces(profileId, ownedIds)
    // Session storage resolves through the Profile registry, including saved
    // windows that are not currently open. Retire those before the identity.
    host.cleanup(profileId, ownedIds)
    host.removeProfile(profileId)
    return fallback.profileId
  } finally { release() }
}
