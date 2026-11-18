import type { DiaImportedTree } from '@inspector/profile-extractor'
import type { DiscoveredBrowserImportProfile } from '@shared/profiles/contracts'

/** Use the already-consented source tree, not profile-wide merged tabs. */
export function expandDiaImportSpaces(
  profiles: readonly DiscoveredBrowserImportProfile[],
  trees: ReadonlyMap<string, DiaImportedTree>,
): DiscoveredBrowserImportProfile[] {
  return profiles.flatMap(profile => {
    const tree = profile.browser === 'dia' ? trees.get(profile.profilePath) : undefined
    const spaces = profile.workspaceId ? tree?.spaces.filter(space => space.id === profile.workspaceId) : tree?.spaces
    if (tree && profile.workspaceId && !spaces?.length) throw new Error('The selected Dia space is no longer available. Choose your spaces again.')
    if (!spaces?.length) return [profile]
    return spaces.map(space => ({ ...profile, id: `${profile.id}:space:${space.id}`,
      workspaceId: space.id, workspaceName: space.name || profile.profileName, isWorkspaceProfile: true,
      pendingImportedTabsSnapshot: space.snapshot,
    }))
  })
}
