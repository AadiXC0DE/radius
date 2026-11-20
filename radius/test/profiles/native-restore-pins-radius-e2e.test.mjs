import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, readFile, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { RadiusProcess, makeFixture, json, repoRoot, radiusRoot, buildFingerprint } from '../lib/isolated-restore-radius-app.mjs'
import { waitForNativeFixture } from '../lib/native-fixture-process.mjs'
import { readExpectedElectronVersion, assertElectronRuntimeVersion } from '../lib/electron-runtime-version.mjs'

const enabled = process.env.RADIUS_NATIVE_RESTORE_PINS_E2E === '1'
const expectedElectron = await readExpectedElectronVersion(radiusRoot)
const cases = [
  { name: 'two-tabs-pin-last', count: 2, pins: [1], groups: 1 },
  { name: 'ten-tabs-pins-middle-last', count: 10, pins: [4, 9], groups: 3 },
  { name: 'hundred-tabs-pin-last', count: 100, pins: [99], groups: 15 },
  { name: 'ten-tabs-canonical-pin-first', count: 10, pins: [0], groups: 3 },
  { name: 'fallback-two-tabs-pin-last', count: 2, pins: [1], groups: 1, stableHost: false },
]

function saved(scenario) {
  const tabs = Array.from({ length: scenario.count }, (_, i) => ({
    id: `saved-${i}`, browserTabId: 61001 + i,
    url: i < 2 ? 'data:text/html,' + encodeURIComponent(`<title>${i === 0 ? 'Grouped research' : 'Pinned reference'}</title><h1>${i === 0 ? 'Grouped research' : 'Pinned reference'}</h1>`) : 'about:blank#w07-shared-url',
    pinned: scenario.pins.includes(i), restoreDisposition: i === 0 ? 'immediate' : 'on-demand',
  }))
  const unpinned = tabs.filter(tab => !tab.pinned)
  const groups = Array.from({ length: scenario.groups }, (_, i) => {
    const members = unpinned.filter((_, index) => index % scenario.groups === i)
    const id = `research-${i}`
    for (const tab of members) tab.groupId = id
    const name = `Research ${i + 1}`
    return { id, name, color: 'blue', collapsed: i > 0, createdAt: 1, tabIds: members.map(tab => tab.id),
      metadata: { electronPersistentTabGroup: { id }, radius: { group: { id, name, kind: 'user', createdAt: 1, pinned: false } } } }
  })
  return { id: 'noncanonical-pin-window', updatedAt: 1, tabs, groups, activeTabId: tabs[0].id }
}

function canonical(native) {
  const groups = new Map(native.groups.map(g => [g.id, g.metadata?.electronPersistentTabGroup?.id]))
  return {
    tabs: native.tabs.map(t => ({ id: t.id, url: t.url, pinned: t.pinned === true, group: t.groupId > 0 ? groups.get(t.groupId) : null, active: t.active === true })),
    groups: native.groups.map(g => ({ id: groups.get(g.id), title: g.title, color: g.color, collapsed: g.collapsed, metadata: g.metadata,
      members: native.tabs.filter(t => t.groupId === g.id).map(t => t.id) })),
  }
}

async function nativePhase(electron, fixture, runDir, snapshot, phase) {
  const profile = phase === 'seed' ? fixture.profile : join(runDir, 'native-probe-profile')
  await mkdir(profile, { recursive: true })
  const config = join(runDir, `${phase}-config.json`)
  const report = join(runDir, `${phase}.json`)
  await json(config, { phase, profile, report, snapshot })
  const log = createWriteStream(join(runDir, `${phase}.log`))
  const child = spawn(electron, [join(radiusRoot, 'test/profiles/fixtures/native-restore-pin-fixture.cjs'), '--use-mock-keychain', '--disable-background-networking'], {
    cwd: radiusRoot, env: { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR,
      HOME: fixture.home, CFFIXED_USER_HOME: fixture.home, CODEX_HOME: fixture.codexHome,
      RADIUS_HOME: fixture.radiusHome, RADIUS_PIN_FIXTURE_CONFIG: config },
    detached: true, stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout.pipe(log, { end: false }); child.stderr.pipe(log, { end: false })
  const exit = await waitForNativeFixture(child, log, { phase })
  await json(join(runDir, `${phase}-exit.json`), exit)
  assert.deepEqual(exit, { code: 0, signal: null })
  const result = JSON.parse(await readFile(report, 'utf8'))
  assertElectronRuntimeVersion(result.electron, expectedElectron)
  return result
}

for (const scenario of cases.filter(s => !process.env.RADIUS_RESTORE_CASE || s.name === process.env.RADIUS_RESTORE_CASE)) test(`full Radius native pin authority: ${scenario.name}`, {
  skip: !enabled && 'Set RADIUS_NATIVE_RESTORE_PINS_E2E=1 with built Radius and its exact pinned Electron', timeout: 180_000,
}, async t => {
  const base = process.env.RADIUS_GROUP_RESTORE_E2E_DIR || join(repoRoot, 'tmp/native-pin-restore-e2e')
  await mkdir(base, { recursive: true })
  const runDir = await mkdtemp(join(base, `${scenario.name}-`))
  t.diagnostic(`Retained full-app evidence: ${runDir}`)
  assert(process.env.RADIUS_ELECTRON_EXEC_PATH, 'Use an exact runtime, never a mutable selector')
  const electron = await realpath(process.env.RADIUS_ELECTRON_EXEC_PATH)
  const fixture = await makeFixture(runDir, scenario)
  const snapshot = saved(scenario)
  const fingerprint = await buildFingerprint()
  await json(join(runDir, 'manifest.json'), { scenario, electron, snapshot, fingerprint })
  const native = await nativePhase(electron, fixture, runDir, snapshot, 'probe')
  assert.equal(native.native.diagnostics.skippedTabCount, 0)
  assert.equal(native.native.diagnostics.skippedGroupCount, 0)
  await nativePhase(electron, fixture, runDir, snapshot, 'seed')
  const expected = canonical(native.native)
  const processes = []
  let beforeLayout
  try {
    for (let generation = 1; generation <= 2; generation++) {
      assert.deepEqual(await buildFingerprint(), fingerprint, 'Frozen build changed')
      const app = new RadiusProcess({ electron, fixture, runDir, generation })
      processes.push(app)
      await app.start()
      const windows = await app.shells()
      assert.equal(windows.length, 1)
      const windowId = windows[0].id
      const actual = await app.main(`const w=e.BrowserWindow.fromId(${windowId});return {tabs:w.getBrowserTabs(),groups:w.getBrowserTabGroups(),diagnostics:w.getBrowserTabSessionRestoreDiagnostics()}`)
      const renderer = await app.renderer(windowId, '({groups:window.__browserShellBenchmark.tabGroups(),native:{layout:window.webContents.getCurrentWindowSnapshot().layout}})')
      // Native snapshots contain handles; retain the serializable renderer layout only.
      await json(join(runDir, `restored-${generation}.json`), { actual, groups: renderer.groups, layout: renderer.native.layout })
      if (process.env.RADIUS_RESTORE_CAPTURE_ADAPTER && generation === 1) {
        const adapter = await import(process.env.RADIUS_RESTORE_CAPTURE_ADAPTER)
        const stop = await adapter.startCapture(app, windowId)
        try { await adapter.demonstrateLiveWindow(app, windowId) } finally { await stop() }
      }
      assert.deepEqual(canonical(actual), expected, 'Radius must preserve native restore order, pins, group membership/metadata and active identity')
      assert.equal(renderer.groups.length, scenario.groups, 'Every native group must project into Radius')
      if (beforeLayout) assert.deepEqual(renderer.native.layout, beforeLayout, 'Second full-app startup preserves layout and focus')
      beforeLayout = renderer.native.layout
      await app.main('setTimeout(()=>e.app.quit(),100);return true')
      await app.waitForCleanExit()
    }
    await json(join(runDir, 'result.json'), { passed: true, exits: processes.map(p=>p.exit) })
  } catch(error) {
    await json(join(runDir, 'result.json'), { passed: false, error: error.stack })
    throw error
  } finally { for (const app of processes) if (!app.exit) await app.cleanupFailure() }
})
