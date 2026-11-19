import { app } from 'electron'
import { join } from 'node:path'

import type { BrowserShellImportedTabsSnapshot } from '@shared/profiles/contracts'
import { writeJsonAtomic } from '@main/lib/encoding/safe-utf8'

function sanitizeProfileId(profileId: string | null): string {
  const value = profileId && profileId.trim() ? profileId.trim() : 'default'
  return value.replace(/[^a-zA-Z0-9._-]/g, '_')
}

export function importedTabsArchivePath(
  profileId: string | null,
  userDataPath = app.getPath('userData'),
): string {
  return join(userDataPath, 'browser-imports', sanitizeProfileId(profileId), 'imported-tabs-v1.json')
}

export function writeImportedTabsArchive(
  profileId: string | null,
  snapshot: BrowserShellImportedTabsSnapshot | null | undefined,
): boolean {
  if (!snapshot || (!snapshot.tabs.length && !snapshot.groups.length)) return false
  try {
    writeJsonAtomic(importedTabsArchivePath(profileId), snapshot)
    return true
  } catch (error) {
    console.warn('[browser-shell:profiles] failed to archive imported tabs snapshot', error)
    return false
  }
}
