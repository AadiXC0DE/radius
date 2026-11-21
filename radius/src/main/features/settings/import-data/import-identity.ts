import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'

type ImportedProfile = Pick<BrowserShellProfileRecord,
  'id' | 'offTheRecord' | 'importedFromBrowser' | 'importedFrom' | 'lastOpenedAtMs' | 'createdAtMs'>

/** The Radius profile a source browser profile was brought into. A source is
 * identified by its browser and profile directory, never by its display name.
 * Older builds could leave several copies of one source; the one the user
 * actually uses wins (most recently opened, then oldest), so every later
 * import converges on a single destination instead of adding another. */
export function importedProfileForSource<T extends ImportedProfile>(
  profiles: readonly T[],
  source: string,
  profilePath: string,
): T | undefined {
  if (!profilePath) return undefined
  return profiles
    .filter(profile => !profile.offTheRecord && profile.importedFromBrowser === source && profile.importedFrom === profilePath)
    .sort((a, b) => (b.lastOpenedAtMs ?? 0) - (a.lastOpenedAtMs ?? 0)
      || (a.createdAtMs ?? 0) - (b.createdAtMs ?? 0) || a.id.localeCompare(b.id))[0]
}
