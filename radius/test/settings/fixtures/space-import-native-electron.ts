import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { app, BrowserWindow, session, webContents } from 'electron'
import { SpaceRegistry } from '../../../src/main/features/profiles/registry/space-registry'
import { buildProfilePartition } from '../../../src/main/features/profiles/registry/partition'
import { writeJsonAtomic } from '../../../src/main/lib/encoding/safe-utf8'
import { commitImportedSpaceCatalog, type PreparedSpaceImport } from '../../../src/main/features/settings/import-data/space-catalog-transaction'
import { nativeImportFingerprint, SpaceImportJournal, syncImportCatalog, writeImportJournalAtomic } from '../../../src/main/features/settings/import-data/space-import-journal'
import { recoverSpaceImportEntry } from '../../../src/main/features/settings/import-data/space-import-reconciliation'
import { compareTabSessionSnapshots } from '../../../src/main/features/tabs/tab-session-equivalence'
import { browserShellProfileTabSessionSnapshotForNativeRestore, normalizeBrowserShellProfileTabSessionSnapshot, type BrowserShellProfileTabSessionSnapshot } from '../../../src/shared/tabs/tab-session'

const directory = process.env.RADIUS_SPACE_NATIVE_DIR
const phase = process.env.RADIUS_SPACE_NATIVE_PHASE
const scenario = process.env.RADIUS_SPACE_NATIVE_SCENARIO
if (!directory || !isAbsolute(directory) || !['baseline', 'attempt', 'restart', 'repeat'].includes(phase ?? '')
  || !['empty', 'fresh-profile', 'committed', 'native-written', 'native-confirmed'].includes(scenario ?? '')) throw new Error('Isolated fixture arguments required')
const startsEmpty = scenario === 'empty' || scenario === 'fresh-profile'
const root = realpathSync(directory)
const userData = join(root, 'user-data'), sessionData = join(root, 'session-data')
for (const path of [userData, sessionData, join(root, 'logs'), join(root, 'crashes')]) mkdirSync(path, { recursive: true, mode: 0o700 })
app.setPath('userData', userData)
app.setPath('sessionData', sessionData)
app.setPath('crashDumps', join(root, 'crashes'))
app.setAppLogsPath(join(root, 'logs'))
app.setActivationPolicy('accessory')
for (const flag of ['use-mock-keychain', 'disable-background-networking', 'disable-component-update', 'disable-sync']) app.commandLine.appendSwitch(flag)
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND')
app.commandLine.appendSwitch('proxy-server', 'http://127.0.0.1:9')
app.on('window-all-closed', () => {})
let stage = 'ready', nativeWrites = 0, blockedRequests = 0, createdWindows = 0
let divergencePaths: string[] = []
let emptyObservation: Record<string, unknown> | undefined
app.on('browser-window-created', () => { createdWindows++ })
app.on('session-created', browserSession => {
  browserSession.webRequest.onBeforeRequest({ urls: ['*://*/*'] }, (_details, callback) => {
    blockedRequests++
    callback({ cancel: true })
  })
})

const profile = { id: 'synthetic-native-profile', name: 'Synthetic Profile', avatar: '',
  partition: scenario === 'fresh-profile' ? buildProfilePartition('synthetic-native-profile') : 'persist:synthetic-space-journal', createdAtMs: 1 }
const existingId = 'space:existing:fixture'
const baseline: BrowserShellProfileTabSessionSnapshot = {
  version: 3, lastActiveWindowId: existingId, windows: [{ id: existingId, updatedAt: 1,
    tabs: [{ id: 'existing-tab', url: 'https://existing.example.test/', title: 'Existing synthetic tab' }],
    groups: [], activeTabId: 'existing-tab' }],
}
const imports = (): PreparedSpaceImport[] => [{ candidate: {
  id: 'synthetic-source', name: 'Synthetic imported Space', source: 'chrome', profilePath: '/synthetic/not-a-real-source',
}, native: { version: 3, tabs: [
  { id: 'pinned', url: 'https://pinned.example.test/', pinned: true },
  { id: 'grouped', url: 'https://grouped.example.test/', groupId: 'synthetic-group' },
], groups: [{ id: 'synthetic-group', name: 'Synthetic group', collapsed: false,
  color: 'blue', createdAt: 1, tabIds: ['grouped'] }], activeTabId: 'pinned' } }]

function isolation() {
  assert.equal(app.getPath('userData'), userData)
  assert.equal(app.getPath('sessionData'), sessionData)
  assert.equal(createdWindows, 0)
  assert.equal(BrowserWindow.getAllWindows().length, 0)
  assert.equal(webContents.getAllWebContents().length, 0)
  assert.equal(blockedRequests, 0, 'The fixture must not initiate web requests')
}
function report(extra: Record<string, unknown>) {
  writeImportJournalAtomic(join(root, `${phase}.json`), {
    passed: true, electron: process.versions.electron, phase, scenario, stage,
    nativeWrites, createdWindows, blockedRequests, mockKeychain: app.commandLine.hasSwitch('use-mock-keychain'),
    adapter: 'fixed-synthetic-profile-native-io', productionBootstrapVerified: false,
    nativePowerLossDurabilityVerified: false, emptyObservation, ...extra,
  })
}

async function run() {
  await app.whenReady()
  assert.equal(process.versions.electron, process.env.RADIUS_EXPECTED_ELECTRON_VERSION)
  assert.equal(process.versions.electron, '44.2.0-sandbox.2.0.34')
  assert.ok(app.commandLine.hasSwitch('use-mock-keychain'))
  const native = scenario === 'fresh-profile' && phase === 'attempt'
    ? session.createBrowserProfile({ id: profile.id, name: profile.name, avatar: '',
      allowChromeHistory: true, allowChromeSettings: true, allowChromeWebUI: true })
    : session.fromPartition(profile.partition)
  assert.equal(native, session.fromPartition(profile.partition), 'Production Profile partition must resolve to the same native session')
  assert.equal(typeof native.setBrowserTabSession, 'function')
  assert.equal(typeof native.getBrowserTabSession, 'function')
  assert.ok(native.storagePath)
  const storage = relative(root, resolve(native.storagePath!))
  assert.ok(storage && !storage.startsWith('..') && !isAbsolute(storage), 'Native storage must be inside the fixture root')

  // Intentionally not tab-session-store.ts: inject ONLY fixed synthetic Profile
  // routing/native I/O, avoiding the application Profile singleton and UI. The
  // native state itself is never mocked, serialized by this fixture or restored
  // manually. Strict normalization/equivalence match the production boundary.
  const readSession = (id: string, strict: boolean): BrowserShellProfileTabSessionSnapshot | null => {
    assert.equal(id, profile.id)
    assert.equal(strict, true)
    const raw = native.getBrowserTabSession()
    const snapshot = normalizeBrowserShellProfileTabSessionSnapshot(raw)
    if (raw != null && !snapshot) throw new Error('Invalid native session')
    return snapshot
  }
  const writeSession = (id: string, snapshot: BrowserShellProfileTabSessionSnapshot): boolean => {
    assert.equal(id, profile.id)
    const normalized = normalizeBrowserShellProfileTabSessionSnapshot(snapshot)
    assert.ok(normalized)
    const expected = browserShellProfileTabSessionSnapshotForNativeRestore(normalized)
    nativeWrites++
    native.setBrowserTabSession(expected)
    const actual = readSession(id, true)
    if (!actual) return false
    const comparison = compareTabSessionSnapshots(actual, expected)
    divergencePaths = comparison.divergences.map(item => item.path)
    return comparison.equivalent
  }
  const catalogPath = join(userData, 'browser-shell-space-catalog.json')
  if (phase === 'baseline') {
    assert.equal(existsSync(catalogPath), false)
    writeJsonAtomic(catalogPath, { version: 1, spaces: [{ id: 'existing', profileId: profile.id,
      name: 'Existing synthetic Space', color: 'blue', createdAtMs: 1 }] })
    syncImportCatalog(catalogPath)
    stage = 'seed-existing-native-session'
    // Explicitly seed a nonempty synthetic existing destination. This does not
    // weaken strict reading or claim coverage for the empty-native-store case.
    assert.equal(writeSession(profile.id, baseline), true)
    isolation()
    report({ nativeWindowCount: readSession(profile.id, true)?.windows.length })
    app.quit()
    return
  }
  if (!startsEmpty || phase !== 'attempt') assert.ok(existsSync(catalogPath), 'Every later phase must use the persisted catalog')
  const registry = new SpaceRegistry({ profiles: () => [profile],
    load: () => existsSync(catalogPath) ? JSON.parse(readFileSync(catalogPath, 'utf8')) : null,
    save: data => writeJsonAtomic(catalogPath, data),
  })
  const journal = new SpaceImportJournal(join(userData, 'settings-space-import-journal-v1.json'))
  const deps = { registry, journal, readSession, writeSession, syncCatalog: () => syncImportCatalog(catalogPath) }
  const current = () => readSession(profile.id, true)
  if (startsEmpty) {
    if (phase === 'attempt') {
      stage = 'first-import-into-unseeded-native-store'
      assert.equal(existsSync(catalogPath), false)
      assert.deepEqual(journal.entries(), [])
      assert.equal(nativeWrites, 0)
      const raw = native.getBrowserTabSession()
      emptyObservation = { rawType: typeof raw, rawIsNull: raw === null, isArray: Array.isArray(raw),
        keys: raw && typeof raw === 'object' ? Object.keys(raw) : null,
        normalizedToNull: normalizeBrowserShellProfileTabSessionSnapshot(raw) === null,
        exactEmptyObject: raw !== null && typeof raw === 'object' && !Array.isArray(raw)
          && Object.getPrototypeOf(raw) === Object.prototype && Reflect.ownKeys(raw).length === 0,
      }
      assert.equal(raw, null, 'Installed .34 documents null, not {}, when no native session exists')
      native.setChromeHistoryEnabled(true)
      // .34 exposes this Profile API at runtime but omits it from Session typings.
      const profileSession = native as typeof native & { setChromeSettingsEnabled(enabled: boolean): void }
      assert.equal(typeof profileSession.setChromeSettingsEnabled, 'function')
      profileSession.setChromeSettingsEnabled(true)
      native.setChromeWebUIEnabled(true)
      assert.equal(native.getBrowserTabSession(), null, 'Profile WebUI initialization must not create restore state')
      emptyObservation.afterProfileWebUiInitializationIsNull = true
      assert.equal(current(), null, 'Strict reads must accept the documented no-session result')
      const result = commitImportedSpaceCatalog(profile.id, imports(), new Map(), deps)
      assert.deepEqual(result, { count: 2, reused: 0 })
      assert.equal(nativeWrites, 1)
    } else {
      stage = 'restart-first-import-without-duplicate-publication'
      const entry = journal.entries()[0]
      assert.ok(entry)
      assert.equal(nativeImportFingerprint(current()), entry.expectedNative)
      assert.equal(recoverSpaceImportEntry(entry, profile.id, deps).state, 'committed')
      assert.deepEqual(commitImportedSpaceCatalog(profile.id, imports(), new Map(), deps), { count: 2, reused: 1 })
      assert.equal(nativeWrites, 0)
    }
    assert.equal(current()?.windows.length, 1)
    assert.equal(journal.entries()[0].phase, 'committed')
    assert.equal(journal.entries().length, 1)
    isolation()
    report({ outcome: 'committed', nativeState: 'expected', nativeWindowCount: 1 })
    app.quit()
    return
  }
  const checkExisting = () => {
    const snapshot = current()
    assert.ok(snapshot)
    const existing = snapshot.windows.find(window => window.id === existingId)
    const expected = browserShellProfileTabSessionSnapshotForNativeRestore(baseline)
    assert.ok(compareTabSessionSnapshots({ ...snapshot, windows: existing ? [existing] : [] }, expected).equivalent,
      'Existing native tabs and last-active selection must survive unchanged')
    assert.equal(registry.snapshotForImport().find(space => space.id === 'existing')?.name, 'Existing synthetic Space')
  }
  stage = 'verify-existing-native-session-after-restart'
  checkExisting()
  const attempt = (checkpoint?: Parameters<typeof commitImportedSpaceCatalog>[3]['checkpoint']) =>
    commitImportedSpaceCatalog(profile.id, imports(), new Map(), { ...deps, checkpoint })
  if (phase === 'attempt') {
    assert.equal(current()?.windows.length, 1)
    stage = 'commit-native-import'
    const result = attempt(point => {
      if (point !== scenario || scenario === 'committed') return
      isolation()
      checkExisting()
      report({ checkpoint: point, journalPhase: journal.entries()[0].phase,
        nativeWindowCount: current()?.windows.length })
      // No flush/sleep/normal app teardown between the checkpoint and SIGKILL.
      process.kill(process.pid, 'SIGKILL')
    })
    assert.equal(scenario, 'committed', 'The requested crash checkpoint must execute')
    assert.deepEqual(result, { count: 2, reused: 0 })
    assert.equal(nativeWrites, 1)
    assert.equal(current()?.windows.length, 2)
    assert.equal(journal.entries()[0].phase, 'committed')
    checkExisting()
    isolation()
    report({ result, journalPhase: 'committed', nativeWindowCount: 2 })
    app.quit()
    return
  }

  stage = 'recover-native-import-after-restart'
  const entry = journal.entries()[0]
  assert.ok(entry)
  const before = current()
  const fingerprint = nativeImportFingerprint(before)
  const nativeState = fingerprint === entry.expectedNative ? 'expected' : fingerprint === entry.beforeNative ? 'before' : 'other'
  const outcome = recoverSpaceImportEntry(entry, profile.id, deps)
  assert.equal(nativeWrites, 0, 'Reconciliation must never write native sessions')
  assert.equal(nativeImportFingerprint(current()), fingerprint)
  if (scenario === 'committed') {
    assert.equal(nativeState, 'expected', 'Normal-exit persistence must actually survive, not merely have a receipt')
    assert.equal(outcome.state, 'committed')
  } else if (scenario === 'native-written') {
    assert.notEqual(outcome.state, 'committed', 'Unacknowledged native publication cannot count as success')
    assert.equal(outcome.state, nativeState === 'before' ? 'rolled-back' : 'needs-attention')
  } else {
    assert.equal(outcome.state, nativeState === 'expected' ? 'committed' : nativeState === 'before' ? 'rolled-back' : 'needs-attention')
  }
  if (outcome.state === 'committed') {
    assert.equal(current()?.windows.length, 2)
    const importedId = entry.receipts[0].spaceId
    if (phase === 'restart') registry.update(importedId, { name: 'Synthetic user edit preserved' })
    const editedCatalog = registry.snapshotForImport()
    assert.deepEqual(attempt(), { count: 2, reused: 1 })
    assert.deepEqual(registry.snapshotForImport(), editedCatalog)
    assert.equal(registry.snapshotForImport().find(space => space.id === importedId)?.name, 'Synthetic user edit preserved')
    assert.equal(journal.entries().length, 1)
    assert.equal(journal.entries()[0].id, entry.id)
  } else if (outcome.state === 'needs-attention') {
    assert.throws(() => attempt(), /recovery review/)
    assert.equal(registry.snapshotForImport().length, 2)
  } else {
    assert.equal(registry.snapshotForImport().length, 1)
    assert.equal(nativeState, 'before')
  }
  assert.equal(nativeWrites, 0, 'A restart must not duplicate publication')
  assert.equal(nativeImportFingerprint(current()), fingerprint)
  assert.equal(statSync(journal.path).mode & 0o777, 0o600)
  const journalText = readFileSync(journal.path, 'utf8')
  for (const text of ['example.test', '/synthetic/not-a-real-source', 'Synthetic imported Space', profile.id]) assert.ok(!journalText.includes(text))
  checkExisting()
  isolation()
  report({ outcome: outcome.state, nativeState, journalPhase: journal.entries()[0].phase,
    nativeWindowCount: current()?.windows.length, catalogCount: registry.snapshotForImport().length })
  app.quit()
}

run().catch(() => {
  // Record only stage/shape diagnostics, never full native snapshots or errors.
  report({ passed: false, reason: 'fixture-assertion-or-native-operation-failed', divergencePaths })
  app.exit(1)
})
