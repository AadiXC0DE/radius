import { app, session } from 'electron'

import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'

import { getProfileRegistry, type ProfileRegistry } from '@main/features/profiles/registry/profile-registry'

import { downloadService } from './download-service'

function getImportedDownloadHistoryAtMs(profile: BrowserShellProfileRecord): number | undefined {
  const summary = profile.importSummary
  if (!summary?.importedAtMs) return undefined
  if (summary.stores?.downloadHistory !== true && !summary.imported.includes('downloadHistory')) {
    return undefined
  }
  return summary.importedAtMs
}

export function registerDownloadsForSession(
  ses: Electron.Session,
  profile?: BrowserShellProfileRecord,
): void {
  downloadService.installSession(ses, {
    importedDownloadHistoryAtMs: profile ? getImportedDownloadHistoryAtMs(profile) : undefined,
  })
}

export async function registerDownloadsForAllProfiles(
  registry: ProfileRegistry = getProfileRegistry(),
): Promise<void> {
  if (!app.isReady()) {
    await app.whenReady()
  }

  for (const profile of registry.listProfiles()) {
    registerDownloadsForSession(session.fromPartition(profile.partition), profile)
  }
}
