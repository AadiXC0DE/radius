import { app } from 'electron'
import { getBrowserImportReceiptStore } from '@main/features/profiles/import/browser-import-receipts-runtime'
import { queueProfileStorageRemoval } from '@main/features/profiles/profile-storage-removal'
import { getProfileRegistry } from '@main/features/profiles/registry/profile-registry'
import { getHistoryImportService, settingsHistoryImportCursors } from './history-runtime'
import { forgetSpaceImportDestination } from './space-import-recovery'

/** Deleting a Profile also deletes what the importer remembers about it.
 * Otherwise the records outlive the Profile: the Space-import journal refuses
 * to bring the same source in again, receipts keep reporting it as imported,
 * saved history progress would apply to a later Profile, and its browser data
 * stays on disk. Each record is independent, so one failure does not stop the
 * rest; the Profile itself is already gone by the time this runs. */
export function forgetDeletedProfileImports(profile: { id: string; storagePath?: string }): void {
  const steps: Array<[string, () => void]> = [
    ['space-import receipts', () => { forgetSpaceImportDestination(profile.id) }],
    ['import receipts', () => {
      // A receipt can name several Profiles deleted one at a time: judge each
      // against the Profiles that exist now, not only the one deleted here.
      // An empty registry is a load failure, never "everything was deleted".
      const live = new Set(getProfileRegistry().listProfiles().map(item => item.id))
      getBrowserImportReceiptStore().forgetDestinations(id => id === profile.id || (live.size > 0 && !live.has(id)))
    }],
    ['history progress', () => { settingsHistoryImportCursors().forgetDestination(profile.id) }],
    ['history updates', () => { getHistoryImportService().forgetDestination(profile.id) }],
    ['browser data', () => { queueProfileStorageRemoval(app.getPath('userData'), profile) }],
  ]
  for (const [label, run] of steps) {
    try { run() } catch (error) {
      console.warn(`[imports] Could not clear ${label} for a deleted profile.`, error instanceof Error ? error.message : error)
    }
  }
}
