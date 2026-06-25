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

test('empty project folder groups restore from the Sol session file', () => {
  const storeSource = readSolSource('src/main/features/tabs/tab-session-store.ts')

  assert.match(
    storeSource,
    /function canWriteWindowSnapshotToNative\(snapshot: BrowserShellTabSessionSnapshot\): boolean \{\s*return snapshot\.tabs\.length > 0 && !windowHasEmptySolProjectFolderGroups\(snapshot\)\s*\}/,
    'empty project folder groups should not be written only through the native session writer',
  )
  assert.match(
    storeSource,
    /main-session:read-profile-using-file-empty-sol-project-groups/,
    'the richer Sol file snapshot should win when native restore cannot represent empty project folders',
  )
  assert.match(
    storeSource,
    /main-session:startup-windows-using-profile-empty-sol-project-groups/,
    'startup restore should bypass stripped native startup windows when the file has empty project folders',
  )
  assert.match(
    storeSource,
    /main-session:write-window-native-and-file/,
    'successful native writes should also refresh the file so stale empty groups cannot be resurrected',
  )
})
