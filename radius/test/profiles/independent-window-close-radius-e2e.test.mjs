/* global process, console, setTimeout */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { RadiusProcess, makeFixture, buildFingerprint, until, json, seedSpace, collectSurface, compareSurfaces, canonicalSnapshot } from '../lib/last-surface-close-radius-app.mjs'

// Full product main/renderer/native windows, all hidden; no virtual display or
// input. PWA uses actual preload IPC; popup uses the actual guest window.open.
const radiusRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const repoRoot = resolve(radiusRoot, '..')
const enabled = process.env.RADIUS_INDEPENDENT_WINDOW_CLOSE_E2E === '1'
const selected = process.env.RADIUS_INDEPENDENT_WINDOW_CASES?.split(',')
const matrix = ['pwa', 'page-popup'].flatMap(mode => [
  { name: `${mode}-browser-first`, mode, order: 'browser-first', spaces: 1 },
  { name: `${mode}-auxiliary-first`, mode, order: 'auxiliary-first', spaces: 1 },
  { name: `${mode}-normal-quit`, mode, order: 'quit', spaces: 1 },
  { name: `${mode}-two-spaces`, mode, order: 'browser-first', spaces: 2 },
])
const sleep = ms => new Promise(resolveSleep => setTimeout(resolveSleep, ms))

async function instrument(runDir, fixture) {
  const original = join(radiusRoot, 'out/main/main.js')
  const source = await readFile(original, 'utf8')
  assert(source.includes('function openPwaAppWindow('))
  assert(source.includes('function openPagePopupWindow('))
  const seam = `\nglobalThis.__w01Independent = {
    windows: () => BrowserWindow.getAllWindows().filter(w=>!w.isDestroyed()).map(w=>({id:w.id,
      mode:getWindowContext(w).mode,hostId:profileSpaceHost(w).id,activeId:profileSpaces.activeWindowFor(w).id,
      profileId:profileWindowManager.getWindowProfileId(w.id),spaceId:spaceIdsByWindow.get(w.id),visible:w.isVisible()})),
    saved: id => readTabSessionProfile(id,true),
    flush: async () => {for(const w of BrowserWindow.getAllWindows())await flushTabSessionForWindow(w);}
  };\n`
  const copy = join(dirname(original), `.w01-independent-${runDir.split('/').at(-1)}.mjs`)
  await writeFile(copy, source + seam, { flag: 'wx' })
  fixture.bootstrap = join(runDir, 'bootstrap.mjs')
  await writeFile(fixture.bootstrap, `import {app} from 'electron'; app.setAppPath(${JSON.stringify(radiusRoot)}); await import(${JSON.stringify(copy)});\n`)
  await json(join(runDir, 'instrumentation.json'), { original, copy,
    sha256: createHash('sha256').update(source + seam).digest('hex'), seam })
}

const windows = app => app.main('return __w01Independent.windows()')
async function openAuxiliary(app, root, mode, url) {
  const before = await windows(app)
  if (mode === 'pwa') {
    const response = await app.renderer(root, `window.browserShell.openPwaAppWindow(${JSON.stringify({ appId: 'w01-local-fixture', name: 'W01 independent PWA', url })})`)
    assert.equal(response.opened, true)
  } else {
    const snapshot = await app.nativeSnapshot(root)
    await app.main(`const page=e.webContents.fromId(${snapshot.activeTabId}); if(!page)throw Error('Missing native source page'); await page.executeJavaScript(${JSON.stringify(`void window.open(${JSON.stringify(url)},'w01-independent-popup','popup,width=640,height=600')`)},true);return true`)
  }
  const added = await until(`${mode} production window`, async () => {
    const rows = (await windows(app)).filter(row => !before.some(old => old.id === row.id) && row.mode === mode)
    return rows.length === 1 ? rows[0] : null
  })
  await until(`${mode} native and renderer content ready`, async () => {
    const snapshot = await app.nativeSnapshot(added.id)
    return snapshot.membershipComplete && snapshot.validation?.valid && snapshot.projectedCount === snapshot.ids.length
      && snapshot.states.some(state => state.url === url)
  })
  await app.assertHidden()
  return added
}

for (const scenario of matrix) test(`independent window close: ${scenario.name}`, {
  skip: !enabled || (selected && !selected.includes(scenario.name)), timeout: 180_000,
}, async () => {
  const base = resolve(process.env.RADIUS_INDEPENDENT_WINDOW_OUTPUT || join(repoRoot, 'tmp/w01-independent-windows'))
  await mkdir(base, { recursive: true })
  const runDir = await mkdtemp(join(base, scenario.name + '-'))
  console.log(`W01 independent ${scenario.name} ${runDir}`)
  const fixture = await makeFixture(runDir)
  await instrument(runDir, fixture)
  const electron = process.env.RADIUS_ELECTRON_EXEC_PATH
  assert(electron?.startsWith('/') && !electron.includes('/electron-current/'))
  assert(process.env.RADIUS_AGENT_RUNTIME_ROOT?.startsWith('/'), 'Explicit retained agent cache required')
  const fingerprint = await buildFingerprint()
  const result = { scenario, gitCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim(),
    sourceSha256: createHash('sha256').update(await readFile(join(radiusRoot, 'src/main/index.ts'))).digest('hex'),
    productionDiff: execFileSync('git', ['diff', '--', 'radius/src/main/index.ts'], { cwd: repoRoot, encoding: 'utf8' }), fingerprint, passed: false }
  const processes = []
  const launch = async () => {
    assert.deepEqual(await buildFingerprint(), fingerprint)
    const app = new RadiusProcess({ electron, fixture, runDir, generation: processes.length + 1 })
    processes.push(app)
    return app.start()
  }
  try {
    const app = await launch()
    const root = (await app.shells())[0].id
    const spaces = await app.renderer(root, 'window.browserShell.profiles.listSpaces()')
    for (let i = 1; i < scenario.spaces; i++) spaces.push(await app.createSpace(root, { profileId: 'default', name: `Independent ${i}`, color: 'blue' }))
    for (const [i, space] of spaces.entries()) await seedSpace(app, await app.switchSpace(root, space.id), i ? 3 : 4, `independent-${scenario.name}-${i}`)
    result.browserBefore = await collectSurface(app, root, spaces, 'browser-before')
    const url = `about:blank#w01-independent-${scenario.name}`
    const auxiliary = await openAuxiliary(app, root, scenario.mode, url)
    result.auxiliary = auxiliary
    result.windowsBefore = await windows(app)
    result.auxiliaryBefore = await app.nativeSnapshot(auxiliary.id)
    assert.notEqual(auxiliary.hostId, result.windowsBefore.find(row => row.id === root).hostId, 'PWA/popup must be an independent physical surface')
    await app.main('await __w01Independent.flush();return true')
    result.savedBefore = await app.main('return __w01Independent.saved("default")')
    if (scenario.order !== 'quit') {
      // Close the physical surface a user closes: the browser's host window,
      // not the Space runtime id (with two Spaces the other runtime keeps it).
      const browser = result.windowsBefore.find(row => row.id === root)
      const close = scenario.order === 'browser-first' ? browser.hostId : auxiliary.id
      const survivor = scenario.order === 'browser-first' ? auxiliary : browser
      await app.closeSurface(close)
      await until('selected physical surface closed or app exited', async () => app.exit
        || !(await windows(app)).some(row => row.id === close || row.hostId === close))
      await sleep(750)
      result.exitAfterFirstClose = app.exit
      if (!app.exit) result.windowsAfterFirstClose = await windows(app)
      await json(join(runDir, 'result.json'), result)
      assert.equal(app.exit, null, 'Closing one legitimate surface must not quit its independent peer')
      assert(result.windowsAfterFirstClose.some(row => row.id === survivor.hostId))
      if (scenario.order === 'auxiliary-first') {
        const after = await collectSurface(app, root, spaces, 'browser-after-auxiliary-close')
        compareSurfaces(result.browserBefore, after)
      } else {
        const after = await app.nativeSnapshot(auxiliary.id)
        assert.deepEqual(after.ids, result.auxiliaryBefore.ids, 'Surviving native tab ids unchanged')
        assert.deepEqual(after.states.map(tab => tab.url), result.auxiliaryBefore.states.map(tab => tab.url))
      }
      await app.assertHidden()
      await app.closeSurface(survivor.hostId)
    } else await app.main('setTimeout(()=>e.app.quit(),100);return true')
    await app.waitForCleanExit()
    const restored = await launch()
    result.restoredWindows = await windows(restored)
    result.restoredSnapshots = await Promise.all((await restored.shells()).map(row => restored.nativeSnapshot(row.id)))
    const restoredUrls = result.restoredSnapshots.flatMap(snapshot => snapshot.states.map(tab => tab.url))
    const browserUrls = result.browserBefore.flatMap(row => row.canonical.tabs.map(tab => tab.url))
    if (scenario.order === 'browser-first') assert(browserUrls.every(url => !restoredUrls.includes(url)), 'Intentionally closed browser sessions must stay closed')
    else {
      for (const expected of browserUrls) assert(restoredUrls.includes(expected), 'Final-close/normal-quit preserves browser session URL')
    }
    if (scenario.mode === 'pwa' && scenario.order !== 'auxiliary-first') assert(restoredUrls.includes(url), 'Final PWA close/normal quit preserves its native session')
    else assert(!restoredUrls.includes(url), 'Closed PWA and ephemeral popup must not restore')
    const expected = scenario.order === 'browser-first' ? [] : result.browserBefore.map(row => row.canonical)
    if (scenario.mode === 'pwa' && scenario.order !== 'auxiliary-first') expected.push(canonicalSnapshot(result.auxiliaryBefore))
    const actual = result.restoredSnapshots.map(canonicalSnapshot)
    for (const snapshot of expected) {
      const matches = actual.filter(candidate => candidate.tabs.some(tab => tab.id === snapshot.tabs[0].id))
      assert.equal(matches.length, 1, 'Exactly one native owner restores each saved session')
      assert.deepEqual(matches[0], snapshot, 'Final-close/normal-quit preserves stable tab IDs, groups, pins, URLs, active tab and layout')
    }
    await restored.main('setTimeout(()=>e.app.quit(),100);return true')
    await restored.waitForCleanExit()
    assert.deepEqual(await buildFingerprint(), fingerprint)
    result.passed = true
  } catch (error) { result.error = error.stack; throw error }
  finally {
    for (const app of processes) if (!app.exit) await app.cleanupFailure()
    result.exits = processes.map(app => ({ ...app.exit, forcedCleanup: app.forcedCleanup }))
    await json(join(runDir, 'result.json'), result)
  }
})
