import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')

function readRadiusSource(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

test('dev shutdown preserves native tab-session restore state', () => {
  const mainSource = readRadiusSource('src/main/index.ts')
  const supervisorSource = readRadiusSource('scripts/dev-supervisor.cjs')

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
  const storeSource = readRadiusSource('src/main/features/tabs/tab-session-store.ts')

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
  assert.doesNotMatch(storeSource, /mergePreservedEmptyGroups/)
  assert.doesNotMatch(storeSource, /legacySnapshot|selectTabSessionRead/)
  assert.doesNotMatch(
    storeSource,
    /windowHasEmptyRadiusProjectFolderGroups|read-profile-using-file-empty-radius-project-groups|startup-windows-using-profile-empty-radius-project-groups/,
    'Radius should not keep the pre-fork fallback that bypassed native restore for empty project folders',
  )
  const windowWriter = storeSource.slice(
    storeSource.indexOf('function writeProfileWindowSnapshot('),
    storeSource.indexOf('export function readTabSessionSnapshot(', storeSource.indexOf('function writeProfileWindowSnapshot(')),
  )
  assert.match(windowWriter, /browserSession\.setBrowserTabSessionWindow\(/)
  assert.match(
    windowWriter,
    /compareTabSessionSnapshots\(readback, expectedProfileSnapshot\)\.equivalent/,
    'native window writes must round-trip the complete product snapshot, including empty groups',
  )
})

test('native session ownership has no route-8 rollback modes or file fallback', () => {
  const storeSource = readRadiusSource('src/main/features/tabs/tab-session-store.ts')
  const equivalenceSource = readRadiusSource('src/main/features/tabs/tab-session-equivalence.ts')

  assert.doesNotMatch(equivalenceSource, /TabSessionReadMode|selectTabSessionRead|RADIUS_TAB_SESSION_READ_MODE/)
  assert.doesNotMatch(storeSource, /legacy|shadow|route8|writeProfileSnapshotFile|readProfileSnapshotFile/)
  assert.match(storeSource, /const normalized = normalizeProfileSnapshot\(browserSession\.getBrowserTabSession\(\)\)/)
  assert.match(storeSource, /migrateRetiredSolProfileTabSessionSnapshot\(normalized\)/)
  assert.match(
    storeSource,
    /browserSession\.setBrowserTabSession\(\s*browserShellProfileTabSessionSnapshotForNativeRestore\(migration\.snapshot\)/,
    'retired Sol URLs should be rewritten and persisted before native window restore',
  )

  const profileWriter = storeSource.slice(
    storeSource.indexOf('function writeProfileSnapshot('),
    storeSource.indexOf('function clearProfileSnapshot('),
  )
  assert.match(
    profileWriter,
    /browserSession\.setBrowserTabSession\([\s\S]*compareTabSessionSnapshots\(readback, normalized\)\.equivalent/,
    'profile writes must use the native store and verify a complete readback',
  )

  const windowWriter = storeSource.slice(
    storeSource.indexOf('function writeProfileWindowSnapshot('),
    storeSource.indexOf('export function readTabSessionSnapshot(', storeSource.indexOf('function writeProfileWindowSnapshot(')),
  )
  assert.match(
    windowWriter,
    /browserSession\.setBrowserTabSessionWindow\([\s\S]*compareTabSessionSnapshots\(readback, expectedProfileSnapshot\)\.equivalent/,
    'window writes must use the native store and verify a complete readback',
  )
})

test('renderer startup adopts constructor-precreated native tabs or fails the invariant clearly', () => {
  const rendererMainSource = readRadiusSource('src/renderer/main.tsx')
  const runtimeSource = readRadiusSource('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')

  assert.match(rendererMainSource, /const RENDERER_IMPORT_STALL_MS = 8_000/)
  assert.match(
    rendererMainSource,
    /startupDebug\('renderer:module-start'\)[\s\S]*startupDebug\('renderer:imports:start'\)/,
  )
  assert.match(rendererMainSource, /renderBootstrapFailure\(error\)/)

  const startupRestore = runtimeSource.slice(
    runtimeSource.indexOf('const initialSnapshot = consumeInitialTabSessionSnapshot()'),
    runtimeSource.indexOf('const promoteTabToFullscreenSlot = React.useCallback'),
  )
  assert.match(startupRestore, /const nativeWindowHandles = getCurrentWindowWebContentsHandles\(\)/)
  assert.match(startupRestore, /manager\.adopt\(handle,/)
  assert.match(startupRestore, /getCurrentWindowSnapshot\(nativeWindowHandles\[0\]\)/)
  assert.match(startupRestore, /workspaceModel\.restoreCommittedSnapshot\(nativeWindowSnapshot,/)
  assert.match(
    startupRestore,
    /native startup restore invariant failed: expected \$\{explicitSnapshot\.tabs\.length\}/,
  )
  assert.match(startupRestore, /workspace\.restore\.empty-product-groups/)
  assert.match(startupRestore, /const wc = manager\.open\(initialLoadUrl\)/)
  assert.match(
    runtimeSource,
    /if \(manager\.size\(\) > 0\) \{[\s\S]*workspaceModel\.getLatest\(\)\.splits\.slots\.length > 0[\s\S]*foldCommittedNativeSnapshotRef\.current\(nativeWindowSnapshot\)/,
    'startup must recover when native tabs exist before the workspace has an active split',
  )
  assert.match(
    startupRestore,
    /const wc = manager\.open\(initialLoadUrl\)[\s\S]*getCurrentWindowSnapshot\(wc\)[\s\S]*foldCommittedNativeSnapshotRef\.current\(nativeWindowSnapshot\)/,
    'fresh first-tab creation must fold its committed native layout without waiting for a later event',
  )
  assert.doesNotMatch(startupRestore, /if \(manager\.size\(\) > 0\) return/)
  assert.match(startupRestore, /reason: 'startup-create-initial-tab'/)

  assert.doesNotMatch(startupRestore, /RESTORE_BOOTSTRAP_FALLBACK_MS/)
  assert.doesNotMatch(startupRestore, /loadPersistedTabGroupsSnapshot/)
  assert.doesNotMatch(startupRestore, /restoreFallbackTimer/)
  assert.doesNotMatch(startupRestore, /restoreWindowSession\(/)
})
