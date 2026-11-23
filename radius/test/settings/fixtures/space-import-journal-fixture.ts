import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SpaceRegistry, type SpaceStoreData } from '../../../src/main/features/profiles/registry/space-registry'
import { commitImportedSpaceCatalog, type PreparedSpaceImport } from '../../../src/main/features/settings/import-data/space-catalog-transaction'
import { SpaceImportJournal, syncImportCatalog, writeImportJournalAtomic } from '../../../src/main/features/settings/import-data/space-import-journal'
import { recoverSpaceImportEntry } from '../../../src/main/features/settings/import-data/space-import-reconciliation'
import { browserShellProfileTabSessionSnapshotForNativeRestore, normalizeBrowserShellProfileTabSessionSnapshot, type BrowserShellProfileTabSessionSnapshot } from '../../../src/shared/tabs/tab-session'

export const profile = { id: 'private-profile-name', name: 'Private account', avatar: '', partition: 'persist:synthetic', createdAtMs: 1 }
export const imported = (): PreparedSpaceImport[] => [{ candidate: {
  id: 'private-source-id', name: 'Private Space name', source: 'chrome', profilePath: '/private/source/path',
}, native: { version: 3, tabs: [{ id: 'tab-1', url: 'https://private.invalid/?token=TOP_SECRET' }], groups: [], activeTabId: 'tab-1' } }]

export function openFixture(root: string, initial: SpaceStoreData = { version: 1, spaces: [
  { id: 'existing', profileId: profile.id, name: 'Keep existing user data', color: 'blue', createdAtMs: 1 },
] }) {
  const catalogPath = join(root, 'browser-shell-space-catalog.json'), nativePath = join(root, 'native.json')
  if (!existsSync(catalogPath)) writeImportJournalAtomic(catalogPath, initial)
  const catalog = (): SpaceStoreData => JSON.parse(readFileSync(catalogPath, 'utf8'))
  const profiles = [profile]
  const registry = new SpaceRegistry({ profiles: () => profiles, load: catalog,
    save: value => writeImportJournalAtomic(catalogPath, value) })
  const journal = new SpaceImportJournal(join(root, 'settings-space-import-journal-v1.json'))
  let mode: 'success' | 'false-clean' | 'false-dirty' | 'throw-dirty' = 'success'
  let readFails = false, writes = 0, syncs = 0
  const readSession = (): BrowserShellProfileTabSessionSnapshot | null => {
    if (readFails) throw new Error('Synthetic native read failure')
    return existsSync(nativePath) ? JSON.parse(readFileSync(nativePath, 'utf8')) : null
  }
  const writeNative = (value: BrowserShellProfileTabSessionSnapshot) => writeImportJournalAtomic(nativePath, value)
  const deps = { registry, journal, readSession,
    syncCatalog() { syncs++; syncImportCatalog(catalogPath) },
    writeSession(_id: string, value: BrowserShellProfileTabSessionSnapshot) {
      writes++
      if (mode === 'false-clean') return false
      const normalized = normalizeBrowserShellProfileTabSessionSnapshot(value)
      if (!normalized) throw new Error('Invalid synthetic native fixture')
      writeNative(browserShellProfileTabSessionSnapshotForNativeRestore(normalized))
      if (mode === 'throw-dirty') throw new Error('Synthetic native exception after mutation')
      return mode === 'success'
    },
  }
  return { registry, journal, catalog, readSession, writeNative, deps,
    addProfile: (other: typeof profile) => profiles.push(other),
    run: (checkpoint?: Parameters<typeof commitImportedSpaceCatalog>[3]['checkpoint'], items = imported()) =>
      commitImportedSpaceCatalog(profile.id, items, new Map(), { ...deps, checkpoint }),
    recover: () => journal.entries().map(entry => recoverSpaceImportEntry(entry, profile.id, deps)),
    mode: (next: typeof mode) => { mode = next }, failRead: () => { readFails = true },
    writes: () => writes, syncs: () => syncs,
  }
}
