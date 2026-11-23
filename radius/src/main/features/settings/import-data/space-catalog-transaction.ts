import { createHash, randomUUID } from 'node:crypto'
import type { SpaceRegistry } from '@main/features/profiles/registry/space-registry'
import type { DiscoveredBrowserImportProfile } from '@shared/profiles/contracts'
import { defaultSpaceLook } from '@shared/profiles/space-look'
import type { BrowserShellPersistedTabEntry, BrowserShellProfileTabSessionSnapshot, BrowserShellProfileWindowSession, BrowserShellTabSessionSnapshot } from '@shared/tabs/tab-session'
import { browserShellProfileTabSessionSnapshotForNativeRestore, normalizeBrowserShellProfileTabSessionSnapshot } from '@shared/tabs/tab-session'
import type { ImportCandidate } from './flow'
import { importFingerprint, nativeImportFingerprint, type SpaceImportJournal, type SpaceImportJournalEntry } from './space-import-journal'
import { recoverSpaceImportEntry } from './space-import-reconciliation'
import { appendMissingImportedTabs, savedSpaceWindows } from './space-tab-merge'

export interface PreparedSpaceImport {
  candidate: ImportCandidate
  native: BrowserShellTabSessionSnapshot | null
}

interface SpaceImportDependencies {
  registry: SpaceRegistry
  readSession(profileId: string, strict: boolean): BrowserShellProfileTabSessionSnapshot | null
  writeSession(profileId: string, snapshot: BrowserShellProfileTabSessionSnapshot): boolean
  now?: () => number
  /** Required by the production writer; omitted only by legacy in-memory tests. */
  journal?: SpaceImportJournal
  syncCatalog?: () => void
  checkpoint?: (point: 'prepared' | 'catalog-published' | 'writing-native' | 'native-written' | 'native-confirmed' | 'committed') => void
  /** A saved window a live browser window currently owns. Its next save would
   * overwrite anything written underneath it, so it is never edited here. */
  isSessionLive?: (sessionId: string) => boolean
  /** A Space some surface has already visited. With no saved window to add to,
   * a new import seed would never be picked up by that surface. */
  hasSessionAssociation?: (spaceId: string) => boolean
  /** Adds tabs through a window that has the Space open, and returns how many
   * it added, or null when no window can take them. */
  addToLiveSpace?: (spaceId: string, tabs: readonly BrowserShellPersistedTabEntry[]) => number | null
}

export interface SpaceImportCommit {
  count: number
  reused: number
  /** Tabs added to Spaces that an earlier import already created. */
  added: number
  /** Names of existing Spaces that are open in a window which could not take their new tabs. */
  inUse: string[]
  /** Existing Spaces whose new tabs the browser engine refused to save. */
  topUpFailed: boolean
}

export function spaceImportSourceProfileKey(candidate: ImportCandidate): string {
  return importFingerprint([candidate.source, candidate.profilePath])
}
export function spaceImportSourceKey(candidate: ImportCandidate): string {
  const original = candidate.data as DiscoveredBrowserImportProfile | undefined
  return importFingerprint([spaceImportSourceProfileKey(candidate), original?.workspaceId || candidate.id])
}

/** Spaces may share sign-ins only within the selected source Profile. */
export function assertSingleSpaceImportProfile(source: ImportCandidate, candidates: readonly ImportCandidate[]): void {
  if (candidates.some(candidate => candidate.source !== source.source || candidate.profilePath !== source.profilePath)) {
    throw new Error('Import Spaces from one browser Profile at a time. Different Profiles must keep separate sign-ins.')
  }
}

/** All source reads/decryption happen before entering this synchronous boundary.
 * Mappings describe committed destinations only, never speculative catalog IDs. */
export function commitImportedSpaceCatalog(
  profileId: string,
  imports: readonly PreparedSpaceImport[],
  mapped: Map<string, string>,
  { registry, readSession, writeSession, now = Date.now, journal, syncCatalog, checkpoint, isSessionLive, hasSessionAssociation, addToLiveSpace }: SpaceImportDependencies,
): SpaceImportCommit {
  if (imports.length) assertSingleSpaceImportProfile(imports[0].candidate, imports.map(item => item.candidate))
  const profileKey = importFingerprint(profileId)
  if (journal && !syncCatalog) throw new Error('Durable Space imports require catalog synchronization.')
  const durableSync = syncCatalog ?? (() => {})
  const receipted = new Set<string>()
  if (journal) {
    for (const entry of journal.entries().filter(entry => entry.profileKey === profileKey)) {
      const result = recoverSpaceImportEntry(entry, profileId, { registry, journal, readSession, syncCatalog: durableSync })
      if (result.state === 'needs-attention') throw new Error('A previous Space import needs recovery review before retrying. Existing data was preserved.')
    }
    const catalog = registry.snapshotForImport()
    for (const entry of journal.entries().filter(entry => entry.profileKey === profileKey && entry.phase === 'committed')) {
      for (const item of imports) {
        const receipt = entry.receipts.find(receipt => receipt.sourceKey === spaceImportSourceKey(item.candidate))
        if (!receipt) continue
        const space = catalog.find(space => space.id === receipt.spaceId)
        // Deleted since: the receipt describes nothing, and bringing the
        // source in again is the request to have the Space back.
        if (!space) continue
        // Moved to another Profile since: it is still the Space this source
        // was brought into, so it stays the destination where it lives now.
        mapped.set(item.candidate.id, receipt.spaceId)
        receipted.add(receipt.spaceId)
      }
    }
  }
  // Discard stale destinations even when this attempt subsequently fails.
  // Only a committed receipt may point into another Profile: a mapping the
  // caller carried over from an earlier attempt proves nothing about a Space
  // that is not this Profile's.
  const currentCatalog = registry.snapshotForImport()
  const owner = new Map(currentCatalog.map(space => [space.id, space.profileId]))
  for (const [source, id] of mapped) {
    if (owner.get(id) !== profileId && !(receipted.has(id) && owner.has(id))) mapped.delete(source)
  }
  // An already committed destination may now contain user edits or live tabs.
  // Replaying this job must not rename it or overwrite its original import seed.
  const pending = imports.filter(({ candidate }) => !mapped.has(candidate.id))
  if (journal && pending.some(({ candidate }) => {
    const original = candidate.data as DiscoveredBrowserImportProfile | undefined
    const legacyProfileKey = createHash('sha256').update(`${candidate.source}\0${candidate.profilePath}`).digest('hex')
    return currentCatalog.some(space => space.profileId === profileId &&
      space.importOrigin?.profileKey === legacyProfileKey &&
      space.importOrigin?.spaceId === (original?.workspaceId || candidate.id))
  })) {
    throw new Error('This source already has an imported Space without a verified receipt. Review the existing destination; it will not be duplicated automatically.')
  }
  // An existing destination keeps everything it has and gains what is new in
  // the source. This is a plain additive session write with no catalog change,
  // so there is nothing for the journal to compensate: repeating it adds nothing.
  const added = new Map<string, number>()
  const inUse: string[] = []
  let topUpFailed = false
  const existing = imports.filter(({ candidate, native }) => mapped.has(candidate.id) && native?.tabs.length)
  // Tabs are saved with the Profile a Space belongs to, which is no longer
  // this import's Profile once the user has moved the Space.
  const owners = new Set(existing.map(({ candidate }) => owner.get(mapped.get(candidate.id) ?? '') ?? profileId))
  for (const ownerId of owners) {
    let before: BrowserShellProfileTabSessionSnapshot | null
    try { before = readSession(ownerId, true) } catch (error) {
      // Another Profile's unreadable tabs are no reason to fail this import.
      if (ownerId === profileId) throw error
      topUpFailed = true
      continue
    }
    let windows = [...(before?.windows ?? [])]
    const addedHere = new Map<string, number>()
    for (const { candidate, native } of existing) {
      const spaceId = mapped.get(candidate.id)
      if (!spaceId || !native || (owner.get(spaceId) ?? profileId) !== ownerId) continue
      const own = savedSpaceWindows(windows, spaceId)
      const known = new Set(own.flatMap(window => window.tabs.map(tab => tab.url)))
      const live = own.filter(window => isSessionLive?.(window.id))
      if (live.length || (!own.length && hasSessionAssociation?.(spaceId))) {
        // A window has this Space open and will save over anything written
        // underneath it, so the new tabs are opened in that window instead.
        // Its own tabs decide what is new; only windows that are saved but
        // not open are compared here.
        const closed = new Set(own.filter(window => !live.includes(window)).flatMap(window => window.tabs.map(tab => tab.url)))
        const opened = addToLiveSpace?.(spaceId, native.tabs.filter(tab => !closed.has(tab.url))) ?? null
        if (opened) added.set(candidate.id, opened)
        else if (opened === null && !native.tabs.every(tab => known.has(tab.url))) inUse.push(candidate.name)
        continue
      }
      if (native.tabs.every(tab => known.has(tab.url))) continue
      const seedId = `space:${encodeURIComponent(spaceId)}:import`
      const target = own.find(window => window.id === seedId) ?? [...own].sort((a, b) => b.updatedAt - a.updatedAt)[0]
      const merged = appendMissingImportedTabs(
        target ?? { id: seedId, updatedAt: now(), tabs: [], groups: [], activeTabId: null }, native, known, now())
      windows = target ? windows.map(window => window === target ? merged.window : window) : [...windows, merged.window]
      addedHere.set(candidate.id, merged.added)
    }
    if (!addedHere.size) continue
    let written = false
    try {
      written = writeSession(ownerId, {
        version: 3, windows, lastActiveWindowId: before?.lastActiveWindowId ?? windows[0]?.id ?? null,
      }) === true
    } catch { /* Reported below. The snapshot only adds: every existing tab is in it unchanged. */ }
    if (written) for (const [id, value] of addedHere) added.set(id, value)
    else topUpFailed = true
  }
  const addedTotal = [...added.values()].reduce((sum, value) => sum + value, 0)
  // The count is what this import added: every tab of a new Space, and only
  // the new tabs of one that was already here. Reporting an existing Space's
  // tabs again would read as "4 added" when nothing changed.
  const count = imports.reduce((sum, item) => sum + (mapped.has(item.candidate.id)
    ? added.get(item.candidate.id) ?? 0
    : item.native?.tabs.length ?? 0), 0)
  if (!pending.length) return { count, reused: imports.length, added: addedTotal, inUse, topUpFailed }
  const previous = readSession(profileId, true)
  const nextMapped = new Map(mapped)
  const prepare = (staged: SpaceRegistry) => {
    const windows: BrowserShellProfileWindowSession[] = []
    for (const { candidate, native } of pending) {
      if (nextMapped.has(candidate.id)) throw new Error('The import contains duplicate Space identities.')
      const look = candidate.look ?? defaultSpaceLook('blue')
      if (!candidate.look && candidate.color) look.colors = [{ hex: candidate.color, x: 0.38, y: 0.25 }]
      const space = staged.create({
        profileId, name: candidate.name, color: 'blue',
        ...(candidate.icon ? { icon: candidate.icon } : {}),
        ...(candidate.look || candidate.color ? { look } : {}),
      })
      nextMapped.set(candidate.id, space.id)
      const original = candidate.data as DiscoveredBrowserImportProfile | undefined
      staged.recordImportOrigin(space.id, {
        browser: candidate.source,
        profileName: original?.sourceProfileName ?? original?.profileName ?? candidate.name,
        profileKey: createHash('sha256').update(`${candidate.source}\0${candidate.profilePath}`).digest('hex'),
        spaceName: original?.workspaceName ?? candidate.name,
        spaceId: original?.workspaceId || candidate.id,
        importedAt: now(),
      })
      if (native) windows.push({
        id: `space:${encodeURIComponent(space.id)}:import`, updatedAt: now(),
        tabs: native.tabs, groups: native.groups, activeTabId: native.activeTabId,
        ...(native.layout ? { layout: native.layout } : {}),
      })
    }
    // Never replace existing session data, even if a generated ID collides
    // with a saved window whose catalog entry has since been removed.
    if (windows.some(window => previous?.windows.some(existing => existing.id === window.id))) {
      throw new Error('An imported Space conflicts with an existing browser session.')
    }
    return windows
  }
  const snapshot = (windows: BrowserShellProfileWindowSession[]): BrowserShellProfileTabSessionSnapshot => ({
    version: 3,
    windows: [...(previous?.windows ?? []), ...windows],
    lastActiveWindowId: previous?.lastActiveWindowId ?? windows[0]?.id ?? null,
  })
  if (journal) {
    const staged = registry.stageImport(prepare, profileId)
    const added = staged.catalog.filter(space => !currentCatalog.some(previous => previous.id === space.id))
    const normalized = normalizeBrowserShellProfileTabSessionSnapshot(snapshot(staged.value))
    if (staged.value.length && !normalized) throw new Error('Invalid imported native session.')
    const expected = staged.value.length && normalized ? browserShellProfileTabSessionSnapshotForNativeRestore(normalized) : previous
    let entry: SpaceImportJournalEntry = {
      id: randomUUID(), profileKey, sourceProfileKey: spaceImportSourceProfileKey(pending[0].candidate), phase: 'prepared',
      beforeNative: nativeImportFingerprint(previous), expectedNative: nativeImportFingerprint(expected),
      createdCatalog: added.map(space => ({ key: importFingerprint(space.id), fingerprint: importFingerprint(space) })),
      receipts: pending.map(item => {
        const spaceId = nextMapped.get(item.candidate.id)
        if (!spaceId) throw new Error('Missing staged Space identity.')
        return { sourceKey: spaceImportSourceKey(item.candidate), spaceId, count: item.native?.tabs.length ?? 0 }
      }),
    }
    journal.save(entry)
    checkpoint?.('prepared')
    staged.publish()
    durableSync()
    checkpoint?.('catalog-published')
    entry = { ...entry, phase: 'writing-native' }; journal.save(entry)
    checkpoint?.('writing-native')
    let written = false
    try { written = !staged.value.length || writeSession(profileId, snapshot(staged.value)) === true } catch { /* The native result is uncertain. */ }
    checkpoint?.('native-written')
    entry = { ...entry, phase: written ? 'native-confirmed' : 'uncertain' }
    journal.save(entry)
    if (written) checkpoint?.('native-confirmed')
    const result = recoverSpaceImportEntry(entry, profileId, { registry, journal, readSession, syncCatalog: durableSync })
    if (result.state !== 'committed') throw new Error(result.state === 'rolled-back'
      ? 'Couldn’t save the imported spaces in the browser engine. The unchanged catalog additions were rolled back.'
      : 'Space import persistence is uncertain. Existing data was preserved; recovery review is required before retrying.')
    checkpoint?.('committed')
  } else {
    registry.commitImport(prepare, windows => !windows.length || writeSession(profileId, snapshot(windows)))
  }
  for (const [source, id] of nextMapped) mapped.set(source, id)
  return { count, reused: imports.length - pending.length, added: addedTotal, inUse, topUpFailed }
}
