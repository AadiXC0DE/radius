import type { BrowserShellProfileRecord, ImportBrowserProfileInput } from '@shared/profiles/contracts'
import { importedTabsSnapshotToTabSessionSnapshot } from '@shared/profiles/imported-tabs-session'
import { planImportedTabsForStartup, selectedImportedTabsSnapshot } from '@shared/profiles/imported-tabs-startup'
import { getSpaceRegistry } from '@main/features/profiles/registry/space-store'
import { readTabSessionProfile, writeTabSessionProfileSnapshot } from '@main/features/tabs/tab-session-store'
import { writeImportedTabsArchive } from './imported-tabs-archive-store'
import { mapArcImportPresentation } from './arc-import-presentation'
import { getProfileRegistry, type ProfileRegistry } from '@main/features/profiles/registry/profile-registry'
import type { SpaceRegistry } from '@main/features/profiles/registry/space-registry'
import { getProfileColorDefinition } from '@shared/profiles/palette'

/** The first space is the Profile's existing entry point. Later spaces get
 * independent native window sessions in that same Profile partition. */
export function attachImportedSpace(profile: BrowserShellProfileRecord, input: ImportBrowserProfileInput, first: boolean,
  registry: SpaceRegistry = getSpaceRegistry(), profiles: ProfileRegistry = getProfileRegistry()): string | null {
  let initial = registry.list().find(space => space.profileId === profile.id)
  const name = (input.sourceWorkspaceName ?? input.sourceProfileName ?? profile.name).trim() || 'Imported Space'
  const presentation = input.sourceBrowser === 'arc' && input.sourcePresentation && input.importOptions?.preferences !== false
    ? mapArcImportPresentation(input.sourcePresentation) : undefined
  const appearance = { ...(presentation?.look ? { look: presentation.look } : {}),
    ...(presentation?.icon !== undefined ? { icon: presentation.icon } : {}) }
  if (first) {
    if (!initial) {
      // Startup sessions use the Profile ID for their first Space. Publish it
      // explicitly; list() intentionally does not synthesize Spaces for newly
      // created Profiles once the catalog is authoritative.
      initial = { id: profile.id, profileId: profile.id, name,
        color: getProfileColorDefinition(profile.color).id, createdAtMs: profile.createdAtMs, ...appearance }
      registry.publishImportEntries([initial])
    } else registry.update(initial.id, { name, ...appearance })
    return initial.id
  }
  if (!initial) throw new Error('The imported profile has no Space entry point.')
  const plan = planImportedTabsForStartup(selectedImportedTabsSnapshot(input.pendingImportedTabsSnapshot, input.importOptions))
  const snapshot = importedTabsSnapshotToTabSessionSnapshot(plan.startupSnapshot)
  // Strict read: an unreadable profile must not be replaced with an empty one.
  const previous = readTabSessionProfile(profile.id, true, profiles)
  const space = registry.create({ profileId: profile.id, name, color: initial.color, ...appearance })
  try {
    if (plan.archiveSnapshot && !writeImportedTabsArchive(`${profile.id}-${space.id}`, plan.archiveSnapshot)) {
      throw new Error('The imported Space recovery archive could not be saved.')
    }
    if (snapshot) {
      const id = `space:${encodeURIComponent(space.id)}:import`
      const windows = [...(previous?.windows ?? []), { id, updatedAt: Date.now(), ...snapshot }]
      if (windows.length > 50) throw new Error('The native profile session has reached its window limit.')
      const saved = writeTabSessionProfileSnapshot(profile.id, {
        version: 3, windows, lastActiveWindowId: previous?.lastActiveWindowId ?? id,
      }, profiles)
      if (!saved) {
        // Do not hide a partially accepted native write by deleting its Space.
        if (!writeTabSessionProfileSnapshot(profile.id, previous, profiles)) {
          throw new Error('The Space session could not be verified or rolled back. Its Space was retained for recovery.')
        }
        registry.remove(space.id)
        throw new Error('The imported Space session did not survive native readback. Its previous session was restored.')
      }
    }
  } catch (error) {
    // If a native session refers to the new Space, leave the recovery entry.
    const current = readTabSessionProfile(profile.id, true, profiles)
    if (!current?.windows.some(window => registry.spaceForSession(profile.id, window.id)?.id === space.id)
      && registry.canRemove(space.id)) registry.remove(space.id)
    throw error
  }
  return space.id
}

/** Account copies may be batched, but the visible order remains the selected
 * source workspace order. Unrelated existing Spaces keep their relative order. */
export function orderImportedSpaces(ids: readonly string[], registry: SpaceRegistry = getSpaceRegistry()): void {
  if (ids.length < 2) return
  const imported = new Set(ids)
  registry.reorder([...registry.list().filter(space => !imported.has(space.id)).map(space => space.id), ...ids])
}
