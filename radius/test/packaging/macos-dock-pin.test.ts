import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createDockPersistentAppValue,
  dockPersistentAppsContainsApp,
  ensureMacOSDockPin,
  isMissingDockPersistentAppsError,
  resolveMacOSAppBundlePath,
  type MacOSDockCommandRunner,
} from '../../src/main/lib/macos-dock-pin.ts'

const executablePath = '/Applications/Radius.app/Contents/MacOS/Radius'
const bundleIdentifier = 'com.inspector.radiusbrowser'

test('resolves only executable paths inside a macOS app bundle', () => {
  assert.equal(resolveMacOSAppBundlePath(executablePath), '/Applications/Radius.app')
  assert.equal(resolveMacOSAppBundlePath('/usr/local/bin/radius'), null)
  assert.equal(resolveMacOSAppBundlePath('/Applications/Radius/Contents/MacOS/Radius'), null)
})

test('recognizes an existing Dock pin by bundle identifier or app URL', () => {
  assert.equal(dockPersistentAppsContainsApp(
    '"bundle-identifier" = "com.inspector.radiusbrowser";',
    bundleIdentifier,
    '/Applications/Radius.app',
  ), true)
  assert.equal(dockPersistentAppsContainsApp(
    '"_CFURLString" = "file:///Applications/Radius.app/";',
    'com.example.changed-identifier',
    '/Applications/Radius.app',
  ), true)
  assert.equal(dockPersistentAppsContainsApp(
    '"bundle-identifier" = "com.apple.Safari";',
    bundleIdentifier,
    '/Applications/Radius.app',
  ), false)
})

test('builds a Dock item with a URL-safe bundle path', () => {
  const value = createDockPersistentAppValue(
    '/Applications/Radius Preview.app',
    bundleIdentifier,
    'Radius "Preview"',
  )
  assert.match(value, /file:\/\/\/Applications\/Radius%20Preview\.app\//u)
  assert.match(value, /"file-label"="Radius \\"Preview\\"";/u)
})

test('does not change the Dock when Radius is already pinned', async () => {
  const calls: Array<{ executable: string; args: readonly string[] }> = []
  const runCommand: MacOSDockCommandRunner = async (executable, args) => {
    calls.push({ executable, args })
    return { stdout: '"bundle-identifier" = "com.inspector.radiusbrowser";' }
  }

  assert.deepEqual(await ensureMacOSDockPin({
    isPackaged: true,
    executablePath,
    platform: 'darwin',
    runCommand,
  }), {
    status: 'already-pinned',
    appBundlePath: '/Applications/Radius.app',
  })
  assert.deepEqual(calls, [{
    executable: '/usr/bin/defaults',
    args: ['read', 'com.apple.dock', 'persistent-apps'],
  }])
})

test('adds Radius to persistent apps and restarts the Dock when absent', async () => {
  const calls: Array<{ executable: string; args: readonly string[] }> = []
  const runCommand: MacOSDockCommandRunner = async (executable, args) => {
    calls.push({ executable, args })
    return { stdout: '"bundle-identifier" = "com.apple.Safari";' }
  }

  assert.deepEqual(await ensureMacOSDockPin({
    isPackaged: true,
    executablePath,
    platform: 'darwin',
    runCommand,
  }), {
    status: 'pinned',
    appBundlePath: '/Applications/Radius.app',
  })
  assert.equal(calls.length, 3)
  assert.deepEqual(calls[1]?.args.slice(0, 4), [
    'write',
    'com.apple.dock',
    'persistent-apps',
    '-array-add',
  ])
  assert.match(calls[1]?.args[4] ?? '', /com\.inspector\.radiusbrowser/u)
  assert.deepEqual(calls[2], { executable: '/usr/bin/killall', args: ['Dock'] })
})

test('creates the Dock preference when persistent apps is missing', async () => {
  const calls: Array<{ executable: string; args: readonly string[] }> = []
  const runCommand: MacOSDockCommandRunner = async (executable, args) => {
    calls.push({ executable, args })
    if (args[0] === 'read') {
      throw Object.assign(new Error('defaults read failed'), {
        stderr: 'The domain/default pair of (com.apple.dock, persistent-apps) does not exist',
      })
    }
    return { stdout: '' }
  }

  assert.deepEqual(await ensureMacOSDockPin({
    isPackaged: true,
    executablePath,
    platform: 'darwin',
    runCommand,
  }), {
    status: 'pinned',
    appBundlePath: '/Applications/Radius.app',
  })
  assert.equal(calls.length, 3)
  assert.equal(isMissingDockPersistentAppsError(Object.assign(new Error(), {
    stderr: 'The domain/default pair of (com.apple.dock, persistent-apps) does not exist',
  })), true)
})

test('silently stops when Dock commands fail unexpectedly', async () => {
  const calls: Array<{ executable: string; args: readonly string[] }> = []
  const runCommand: MacOSDockCommandRunner = async (executable, args) => {
    calls.push({ executable, args })
    throw new Error('preferences unavailable')
  }

  assert.deepEqual(await ensureMacOSDockPin({
    isPackaged: true,
    executablePath,
    platform: 'darwin',
    runCommand,
  }), {
    status: 'failed',
    appBundlePath: '/Applications/Radius.app',
  })
  assert.equal(calls.length, 1)
})

test('skips development builds and non-macOS platforms', async () => {
  const runCommand: MacOSDockCommandRunner = async () => {
    throw new Error('command should not run')
  }
  assert.deepEqual(await ensureMacOSDockPin({
    isPackaged: false,
    executablePath,
    platform: 'darwin',
    runCommand,
  }), { status: 'skipped', reason: 'not-packaged' })
  assert.deepEqual(await ensureMacOSDockPin({
    isPackaged: true,
    executablePath,
    platform: 'linux',
    runCommand,
  }), { status: 'skipped', reason: 'not-macos' })
})
