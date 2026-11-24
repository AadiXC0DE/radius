/* global process */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { instrumentPhysicalSurfaceClose, closePhysicalSurface, cleanupPhysicalSurfaceClose } from '../lib/physical-surface-close-fixture.mjs'
import { assertElectronRuntimeVersion } from '../lib/electron-runtime-version.mjs'
import { RadiusProcess, makeFixture, buildFingerprint, until, json, seedSpace, collectSurface, compareSurfaces,
  appEnvironment, radiusRoot, repoRoot, expectedElectron, sleep } from '../lib/last-surface-close-radius-app.mjs'

// Helpers live in ../lib/last-surface-close-radius-app.mjs so other test files
// can share them without registering (and running) this file's matrix again.

// Full built Radius, not a replacement BrowserWindow fixture. Adapted from the
// Nov 19 bug-bash launch/protocol/seed/close-relaunch probes; no tmp/ dependency.
// Run after building Radius (this test never builds or installs anything):
// RADIUS_LAST_SURFACE_CLOSE_E2E=1 RADIUS_ELECTRON_EXEC_PATH=/exact/Electron \
//   node --test test/profiles/last-surface-close-radius-e2e.test.mjs
// Fixtures, raw snapshots, protocol operations, build hashes and process exit
const enabled = process.env.RADIUS_LAST_SURFACE_CLOSE_E2E === '1'
const matrix = [
  { name: 'one-space-one-tab', counts: [1] },
  { name: 'two-spaces-4-3', counts: [4, 3] },
  { name: 'four-spaces-12-8-5-2', counts: [12, 8, 5, 2] },
  { name: 'two-spaces-50-3', counts: [50, 3] },
  { name: 'two-surfaces-ordinary-close-then-last-close', counts: [4, 3], secondCounts: [2, 2] },
  { name: 'stable-host-disabled-two-spaces-4-3', counts: [4, 3], stableHost: false },
]

for (const scenario of matrix) {
  test(`last surface close restores full Radius state (${scenario.name})`, {
    skip: !enabled ? 'Set RADIUS_LAST_SURFACE_CLOSE_E2E=1; requires built Radius and its exact pinned Electron' : process.platform !== 'darwin' ? 'macOS native Spaces integration' : false,
    timeout: 300_000,
  }, async t => {
    const base = resolve(process.env.RADIUS_LAST_SURFACE_CLOSE_E2E_DIR || join(repoRoot, 'tmp'))
    await mkdir(base, { recursive: true })
    const runDir = await mkdtemp(join(base, `last-surface-close-${scenario.name}-`))
    t.diagnostic(`Retained fixtures and exact run logs: ${runDir}`)
    const fixture = await makeFixture(runDir, scenario)
    const require = createRequire(join(radiusRoot, 'package.json'))
    const requestedElectron = process.env.RADIUS_ELECTRON_EXEC_PATH || process.env.ELECTRON_EXEC_PATH || require('@sandbox-technologies/electron')
    assert(!requestedElectron.includes('/electron-current/'), 'Mutable Electron selectors are not allowed')
    const electron = await realpath(requestedElectron)
    if (process.env.RADIUS_ELECTRON_EXEC_PATH && process.env.ELECTRON_EXEC_PATH) {
      assert.equal(await realpath(process.env.ELECTRON_EXEC_PATH), electron, 'Electron overrides must select the same binary')
    }
    const electronVersion = execFileSync(electron, ['-p', 'process.versions.electron'], {
      env: { ...appEnvironment(fixture, electron, runDir, 0), ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8', timeout: 10_000,
    }).trim()
    assertElectronRuntimeVersion(electronVersion, expectedElectron)
    const fingerprint = await buildFingerprint()
    await json(join(runDir, 'manifest.json'), { scenario, electron, electronVersion, fingerprint,
      gitCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim() })
    const processes = []
    let instrumentation
    const launch = async () => {
      assert.deepEqual(await buildFingerprint(), fingerprint, 'Built Radius changed concurrently; rerun against a frozen build')
      const app = new RadiusProcess({ electron, fixture, runDir, generation: processes.length + 1 })
      processes.push(app)
      return app.start()
    }
    try {
      instrumentation = await instrumentPhysicalSurfaceClose(radiusRoot, runDir, fixture)
      const app = await launch()
      const firstRoot = (await app.shells())[0].id
      const initialSpaces = await app.renderer(firstRoot, 'window.browserShell.profiles.listSpaces()')
      assert.equal(initialSpaces.length, 1, 'Fresh isolated fixture must have one default Space')
      const spaces = [initialSpaces[0]]
      for (let index = 1; index < scenario.counts.length; index++) {
        spaces.push(await app.createSpace(firstRoot, { profileId: 'default', name: `E2E Space ${index + 1}`, color: 'purple' }))
      }
      for (let index = 0; index < spaces.length; index++) {
        await seedSpace(app, await app.switchSpace(firstRoot, spaces[index].id), scenario.counts[index], `surface-1-space-${index}`)
      }
      let expected = await collectSurface(app, firstRoot, spaces, 'before-first-surface')
      assert.deepEqual(expected.map(row => row.canonical.tabs.length), scenario.counts)
      let lastRoot = firstRoot
      if (scenario.secondCounts) {
        const originalIds = (await app.shells()).map(row => row.id)
        await app.main(`const walk=m=>m.items.flatMap(item=>[item,...(item.submenu?walk(item.submenu):[])]);
          const item=walk(e.Menu.getApplicationMenu()).find(item=>item.label==='New Window for Current Profile');
          if (!item) throw new Error('Real New Window menu command is missing'); item.click(item,e.BrowserWindow.fromId(${firstRoot}),{}); return true`)
        const secondShells = await until('second full Radius surface', async () => {
          const rows = (await app.shells()).filter(row => !originalIds.includes(row.id))
          return rows.length === spaces.length && rows.every(row => row.ready) ? rows : null
        })
        lastRoot = Math.min(...secondShells.map(row => row.id))
        for (let index = 0; index < spaces.length; index++) {
          await seedSpace(app, await app.switchSpace(lastRoot, spaces[index].id), scenario.secondCounts[index], `surface-2-space-${index}`)
        }
        const survivor = await collectSurface(app, lastRoot, spaces, 'before-second-surface')
        const retiredIds = new Set(expected.flatMap(row => row.canonical.tabs.map(tab => tab.id)))
        await closePhysicalSurface(app, firstRoot)
        await until('ordinary close removes only the first logical surface', async () => {
          const rows = await app.shells()
          return rows.length === spaces.length && originalIds.every(id => !rows.some(row => row.id === id))
        })
        await sleep(750)
        assert.equal(app.exit, null, 'Closing one of two surfaces must not quit Radius')
        const afterOrdinaryClose = await collectSurface(app, lastRoot, spaces, 'after-ordinary-close')
        compareSurfaces(survivor, afterOrdinaryClose)
        assert(afterOrdinaryClose.every(row => row.canonical.tabs.every(tab => !retiredIds.has(tab.id))))
        expected = survivor
      }
      await closePhysicalSurface(app, lastRoot)
      await app.waitForCleanExit()
      const restored = await launch()
      await until('exact restored Space runtime count', async () => (await restored.shells()).length === spaces.length)
      const restoredRoot = Math.min(...(await restored.shells()).map(row => row.id))
      const after = await collectSurface(restored, restoredRoot, spaces, 'after-relaunch')
      compareSurfaces(expected, after)
      await restored.assertHidden()
      // Cleanup also exercises the real final close; never app.exit()/destroy()
      // or a signal on a successful path.
      await closePhysicalSurface(restored, restoredRoot)
      await restored.waitForCleanExit()
      assert.deepEqual(await buildFingerprint(), fingerprint, 'Built Radius changed during the run; result is invalid')
      await json(join(runDir, 'result.json'), { passed: true, scenario: scenario.name, exits: processes.map(app => app.exit) })
    } catch (error) {
      await json(join(runDir, 'result.json'), { passed: false, scenario: scenario.name, error: error.stack,
        buildChanged: JSON.stringify(await buildFingerprint().catch(() => null)) !== JSON.stringify(fingerprint) })
      throw error
    } finally {
      for (const app of processes) if (!app.exit) await app.cleanupFailure()
      if (instrumentation) await cleanupPhysicalSurfaceClose(instrumentation, processes)
    }
  })
}
