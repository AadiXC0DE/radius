import type { BrowserShellProfileRecord } from './contracts'
import { resolveProfileColor } from './palette'
import type { NativeBrowserShellSpace } from '../native-shell/contracts'

/** Profile identity/creation order, never selection, recency, or default rank. */
export function projectProfileSpaces(profiles: readonly BrowserShellProfileRecord[], currentId: string | null): NativeBrowserShellSpace[] {
  if (!currentId || !profiles.some(profile => profile.id === currentId && !profile.offTheRecord)) return []
  return profiles.filter(profile => !profile.offTheRecord)
    .slice().sort((a, b) => a.createdAtMs - b.createdAtMs || a.id.localeCompare(b.id))
    .map(profile => ({ id: profile.id, name: profile.name, color: resolveProfileColor(profile).hex, active: profile.id === currentId }))
}
