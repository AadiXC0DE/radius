import type { SpaceRegistry } from '@main/features/profiles/registry/space-registry'
import type { BrowserShellProfileTabSessionSnapshot } from '@shared/tabs/tab-session'
import { importFingerprint, nativeImportFingerprint, type SpaceImportJournal, type SpaceImportJournalEntry } from './space-import-journal'

export interface SpaceImportRecoveryDependencies {
  registry: SpaceRegistry
  journal: SpaceImportJournal
  readSession(profileId: string, strict: boolean): BrowserShellProfileTabSessionSnapshot | null
  syncCatalog(): void
}
export interface SpaceImportRecoveryResult {
  operationId: string
  state: 'committed' | 'rolled-back' | 'needs-attention'
  reason?: 'native-unreadable' | 'native-uncertain' | 'catalog-changed' | 'profile-missing' | 'persistence-failed'
}

/** Never writes native sessions or restores a historical whole catalog. After a
 * crash, only exact evidence can finalize a receipt or authorize compensation. */
export function recoverSpaceImportEntry(
  entry: SpaceImportJournalEntry,
  profileId: string,
  { registry, journal, readSession, syncCatalog }: SpaceImportRecoveryDependencies,
): SpaceImportRecoveryResult {
  const operationId = entry.id
  if (entry.phase === 'committed' || entry.phase === 'rolled-back') return { operationId, state: entry.phase }
  if (importFingerprint(profileId) !== entry.profileKey) return { operationId, state: 'needs-attention', reason: 'profile-missing' }
  let native: string
  try { native = nativeImportFingerprint(readSession(profileId, true)) }
  catch { return { operationId, state: 'needs-attention', reason: 'native-unreadable' } }
  const catalog = registry.snapshotForImport()
  const destinationsPresent = entry.receipts.every(receipt =>
    catalog.some(space => space.id === receipt.spaceId && importFingerprint(space.profileId) === entry.profileKey))
  // Exact readback alone cannot distinguish a successful native call from a
  // false/throw whose compensation failed. Only a durably recorded true result
  // authorizes success; a crash before that acknowledgement stays unresolved.
  if (entry.phase === 'native-confirmed' && native === entry.expectedNative && destinationsPresent) {
    try { journal.save({ ...entry, phase: 'committed' }) }
    catch { return { operationId, state: 'needs-attention', reason: 'persistence-failed' } }
    return { operationId, state: 'committed' }
  }
  // A false native result is not proof of compensation, even if its partial
  // state happens to resemble the desired seed. Preserve it for review.
  if (native !== entry.beforeNative) return { operationId, state: 'needs-attention', reason: 'native-uncertain' }
  const owned = new Map(entry.createdCatalog.map(item => [item.key, item.fingerprint]))
  const present = catalog.filter(space => owned.has(importFingerprint(space.id)))
  const unchanged = (space: typeof catalog[number]) => owned.get(importFingerprint(space.id)) === importFingerprint(space)
  if (present.some(space => !unchanged(space))) return { operationId, state: 'needs-attention', reason: 'catalog-changed' }
  try {
    registry.removeImportEntries(present.map(space => space.id), unchanged)
    syncCatalog()
    journal.save({ ...entry, phase: 'rolled-back' })
  } catch { return { operationId, state: 'needs-attention', reason: 'persistence-failed' } }
  return { operationId, state: 'rolled-back' }
}
