import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'

import { ensureProfileRecord } from '@main/features/profiles/import/create-or-import-profile'
import { getProfileRegistry, type ProfileRegistry } from '@main/features/profiles/registry/profile-registry'

export function ensureDefaultProfile(
  registry: ProfileRegistry = getProfileRegistry(),
): BrowserShellProfileRecord {
  const defaultProfileId = registry.getDefaultProfileId()
  if (defaultProfileId) {
    const existing = registry.getProfile(defaultProfileId)
    if (existing) {
      return existing
    }
  }

  return ensureProfileRecord(
    {
      id: 'default',
      name: 'Default',
      avatar: '',
    },
    registry,
  )
}
