import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')

function readSolSource(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

test('dev shutdown preserves native tab-session restore state', () => {
  const mainSource = readSolSource('src/main/index.ts')
  const supervisorSource = readSolSource('scripts/dev-supervisor.cjs')

  assert.match(mainSource, /function requestQuitFromSignal\(signal: NodeJS\.Signals\): void/)
  assert.match(
    mainSource,
    /startupDebug\('main:signal-quit'[\s\S]*appQuitRequested = true[\s\S]*app\.quit\(\)/,
    'SIGINT/SIGTERM should run the normal app quit path before windows close',
  )
  assert.match(mainSource, /process\.once\('SIGINT', \(\) => requestQuitFromSignal\('SIGINT'\)\)/)
  assert.match(mainSource, /process\.once\('SIGTERM', \(\) => requestQuitFromSignal\('SIGTERM'\)\)/)

  assert.match(
    supervisorSource,
    /if \(!shuttingDown\) \{[\s\S]*process\.exit\(code \?\? \(signal \? 1 : 0\)\);[\s\S]*\}\n\s*\/\/ During an intentional shutdown/,
    'the dev supervisor should not exit immediately after a requested shutdown',
  )
  assert.doesNotMatch(
    supervisorSource,
    /process\.exit\(shutdownExitCode\);/,
    'exiting immediately from the child exit handler would trigger SIGKILL before Electron flushes native tab-session state',
  )
})

test('empty project folder groups use the native tab-session writer', () => {
  const storeSource = readSolSource('src/main/features/tabs/tab-session-store.ts')

  assert.match(
    storeSource,
    /function canWriteProfileSnapshotToNative\(\s*snapshot: BrowserShellProfileTabSessionSnapshot,\s*\): boolean \{\s*return snapshot\.windows\.every\(\(window\) => window\.tabs\.length > 0 \|\| window\.groups\.length > 0\)\s*\}/,
    'profile snapshots with preserved empty groups should use the native tab-session writer',
  )
  assert.match(
    storeSource,
    /function canWriteWindowSnapshotToNative\(snapshot: BrowserShellTabSessionSnapshot\): boolean \{\s*return snapshot\.tabs\.length > 0 \|\| snapshot\.groups\.length > 0\s*\}/,
    'window snapshots with preserved empty groups should use the native tab-session writer',
  )
  assert.match(
    storeSource,
    /function mergePreservedEmptyGroups\(/,
    'native snapshots that drop preserved empty groups should be repaired from the file snapshot',
  )
  assert.match(
    storeSource,
    /mergePreservedEmptyGroupsIntoProfileSnapshot\(nativeRead\.snapshot, legacySnapshot\)/,
    'profile restore should keep file-backed preserved empty groups when native omits them',
  )
  assert.match(
    storeSource,
    /const selection = selectTabSessionRead\(/,
    'startup restore should pass the merged profile snapshots through the route-8 equivalence gate',
  )
  assert.doesNotMatch(
    storeSource,
    /windowHasEmptySolProjectFolderGroups|read-profile-using-file-empty-sol-project-groups|startup-windows-using-profile-empty-sol-project-groups/,
    'Sol should not keep the pre-fork fallback that bypassed native restore for empty project folders',
  )
  const windowWriter = storeSource.slice(
    storeSource.indexOf('function writeProfileWindowSnapshot('),
    storeSource.indexOf('function readProfileSnapshot(', storeSource.indexOf('function writeProfileWindowSnapshot(')),
  )
  assert.match(windowWriter, /browserSession\.setBrowserTabSessionWindow\(/)
  assert.match(
    windowWriter,
    /writeProfileSnapshotFile\(sessionPathsFor\(profileId\)\[0\], profileSnapshotForFile\)[\s\S]*browserSession\.setBrowserTabSessionWindow\(/,
    'reversible cutover writes the last-known-good legacy snapshot before mirroring to native persistence',
  )
})

test('route-8 read cutover cannot conceal divergence or fallback', () => {
  const storeSource = readSolSource('src/main/features/tabs/tab-session-store.ts')
  const equivalenceSource = readSolSource('src/main/features/tabs/tab-session-equivalence.ts')

  assert.match(equivalenceSource, /return 'bridge'/, 'the Electron-backed bridge should be the default')
  assert.match(equivalenceSource, /trigger: 'snapshot-divergence'/)
  assert.match(equivalenceSource, /source: 'legacy',[\s\S]*fallback: true/)
  assert.match(storeSource, /status: 'failed'/)
  assert.match(storeSource, /selectedRecoveryPath/)
  assert.match(storeSource, /nativeRevision/)
  assert.match(storeSource, /legacyRevision/)
  assert.match(storeSource, /divergences: selection\.comparison\?\.divergences \?\? \[\]/)
  assert.match(storeSource, /\.route8-diagnostics\.json/)
  assert.match(storeSource, /const keepLegacyWriter = readMode !== 'bridge'/)
  assert.match(storeSource, /if \(!verification\.trigger\) \{\s*removeLegacySnapshotFiles\(profileId\)/)
  assert.match(storeSource, /native-migration-readback-diverged/)
  assert.match(
    storeSource,
    /compareTabSessionSnapshots\(migratedSnapshot, legacySnapshot\)[\s\S]*removeLegacySnapshotFiles\(profileId\)/,
    'legacy files may be retired only after native readback is equivalent',
  )

  const profileWriter = storeSource.slice(
    storeSource.indexOf('function writeProfileSnapshot('),
    storeSource.indexOf('function clearProfileSnapshot('),
  )
  assert.match(
    profileWriter,
    /writeProfileSnapshotFile\(sessionPathsFor\(profileId\)\[0\], normalized\)[\s\S]*browserSession\.setBrowserTabSession\([\s\S]*verifyNativeProfileSnapshotWrite\(browserSession, normalized\)[\s\S]*removeLegacySnapshotFiles\(profileId\)/,
    'bridge writes must keep the current legacy snapshot until native readback is equivalent',
  )

  const windowWriter = storeSource.slice(
    storeSource.indexOf('function writeProfileWindowSnapshot('),
    storeSource.indexOf('function readProfileSnapshot(', storeSource.indexOf('function writeProfileWindowSnapshot(')),
  )
  assert.match(
    windowWriter,
    /writeProfileSnapshotFile\(sessionPathsFor\(profileId\)\[0\], profileSnapshotForFile\)[\s\S]*browserSession\.setBrowserTabSessionWindow\([\s\S]*verifyNativeProfileSnapshotWrite\(browserSession, profileSnapshotForFile\)[\s\S]*removeLegacySnapshotFiles\(profileId\)/,
    'window writes must keep the current legacy snapshot until native readback is equivalent',
  )
  assert.match(storeSource, /native-profile-\$\{verification\.trigger\}/)
  assert.match(storeSource, /native-window-\$\{verification\.trigger\}/)
})

test('renderer startup and restored-tab bootstrap cannot strand the static splash', () => {
  const rendererMainSource = readSolSource('src/renderer/main.tsx')
  const runtimeSource = readSolSource('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')

  assert.match(rendererMainSource, /const RENDERER_IMPORT_STALL_MS = 8_000/)
  assert.match(
    rendererMainSource,
    /startupDebug\('renderer:module-start'\)[\s\S]*startupDebug\('renderer:imports:start'\)/,
    'host renderer should emit startup logs before loading the heavy app graph',
  )
  assert.match(rendererMainSource, /startupDebug\('renderer:imports:still-pending'/)
  assert.match(rendererMainSource, /function importStartupModule<T>\(label: string,/)
  assert.match(rendererMainSource, /startupDebug\('renderer:import:failed'/)
  assert.match(rendererMainSource, /renderBootstrapFailure\(error\)/)

  assert.match(runtimeSource, /const RESTORE_BOOTSTRAP_FALLBACK_MS = 8_000/)
  assert.match(runtimeSource, /function tabSlotsForRestoredNativeOrder\(/)
  assert.match(runtimeSource, /const completeRestoreBootstrapFallback = \(reason: string, error\?: unknown\): boolean =>/)
  assert.match(runtimeSource, /const restoreFallbackTimer = window\.setTimeout/)
  assert.match(runtimeSource, /completeRestoreBootstrapFallback\('timeout'\)/)
  assert.match(runtimeSource, /completeRestoreBootstrapFallback\('error', error\)/)
  assert.match(
    runtimeSource,
    /tabSlotsForRestoredNativeOrder\(\s*nativeWindowSnapshot\.layout as TabSlotsState,/,
    'adopted native handles should repair empty native layouts from handle order',
  )
  assert.match(
    runtimeSource,
    /tabSlotsForRestoredNativeOrder\(\s*restored\.snapshot\.layout as TabSlotsState,/,
    'restored session handles should repair empty native layouts from handle order',
  )
})
