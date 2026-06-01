import { app, session } from 'electron'

import { getProfileRegistry, type ProfileRegistry } from '@main/features/profiles/registry/profile-registry'

import { downloadService } from './download-service'

export function registerDownloadsForSession(ses: Electron.Session, scopeId: string): void {
  downloadService.installSession(ses, scopeId)
}

export async function registerDownloadsForAllProfiles(
  registry: ProfileRegistry = getProfileRegistry(),
): Promise<void> {
  if (!app.isReady()) {
    await app.whenReady()
  }

  for (const profile of registry.listProfiles()) {
    registerDownloadsForSession(session.fromPartition(profile.partition), profile.partition)
  }
}
