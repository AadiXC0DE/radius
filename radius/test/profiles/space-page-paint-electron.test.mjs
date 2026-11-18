import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import console from 'node:console'
import { access, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import test from 'node:test'
import { clearTimeout, setTimeout } from 'node:timers'
import { SpacePaintBaselines, spacePaintSwitchSchedule } from './fixtures/space-page-paint-assertions.mjs'

for (let count = 3; count <= 12; count++) {
  test(`paint schedule makes real switches across all ${count} Spaces`, () => {
    const schedule = spacePaintSwitchSchedule(count, 120)
    let previous = count - 1
    for (const selected of schedule) {
      assert.notEqual(selected, previous)
      previous = selected
    }
    assert.equal(schedule.length, 120)
    assert.equal(new Set(schedule.slice(0, count)).size, count)
  })
}

test('paint baselines reject replacement tabs, reloads and lost drafts without reseeding', () => {
  const baselines = new SpacePaintBaselines()
  const original = { windowId: 1, tabId: 2, handleId: 3, documentId: 'original-document', draft: 'unsent' }
  baselines.record('space-a', original)
  baselines.verify('space-a', { ...original })
  for (const patch of [{ windowId: 4 }, { tabId: 5 }, { handleId: 6 },
    { documentId: 'replacement-document' }, { draft: 'initial' },
    { tabId: 5, documentId: 'replacement-document', draft: 'unsent' }]) {
    assert.throws(() => baselines.verify('space-a', { ...original, ...patch }), /replaced its tab\/document or lost its draft/)
  }
  assert.throws(() => baselines.record('space-a', { ...original, tabId: 5 }), /only be recorded once/)
  assert.throws(() => baselines.verify('space-b', original), /warmup baseline/)
  baselines.verify('space-a', original)
})

// Run a built Radius application, not a model-only fixture. In particular,
// native geometry/readiness alone cannot prove that a page is actually painted.
test('retained Space pages paint without reloads or lost drafts', {
  skip: process.platform !== 'darwin' || !process.env.RADIUS_ELECTRON_EXEC_PATH
    || !process.env.RADIUS_SPACE_PAINT_BUILD || !process.env.CODEX_VIRTUAL_DISPLAY_ID,
  timeout: 180_000,
}, async () => {
  const radius = resolve(import.meta.dirname, '../..')
  const dir = await mkdtemp(join(tmpdir(), 'radius-space-page-paint-'))
  const build = resolve(process.env.RADIUS_SPACE_PAINT_BUILD)
  await access(join(build, 'main/main.js'))
  const headers = process.env.RADIUS_NODE_HEADERS
    ?? join(homedir(), 'Library/Caches/node-gyp/44.2.0/include/node')
  execFileSync('/usr/bin/clang++', ['-std=c++17', '-shared', '-fPIC', '-undefined', 'dynamic_lookup', '-fobjc-arc',
    '-framework', 'AppKit', '-I', headers, join(import.meta.dirname, 'fixtures/space-activation-guard.mm'),
    '-o', join(dir, 'activation-guard.node')])
  const env = { ...process.env, RADIUS_SPACES_TEST_DIR: dir,
    RADIUS_SPACE_PAINT_ROOT: radius, RADIUS_SPACE_PAINT_BUILD: build,
    // This test runs an SDK executable, not a packaged Radius app.
    ELECTRON_EARLY_REGISTER_SCHEMES: JSON.stringify([{ scheme: 'radius', privileges: {
      standard: true, secure: true, supportFetchAPI: true, corsEnabled: true,
    } }]),
  }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_OVERRIDE_DIST_PATH
  const child = spawn(resolve(env.RADIUS_ELECTRON_EXEC_PATH), [
    join(import.meta.dirname, 'fixtures/space-page-paint-electron.mjs'),
    '--use-mock-keychain', '--disable-background-networking',
  ], { env, cwd: radius, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.on('data', chunk => { output += chunk })
  const timer = setTimeout(() => child.kill('SIGKILL'), 165_000)
  let code
  try { code = await new Promise((done, fail) => { child.once('error', fail); child.once('exit', done) }) }
  finally { clearTimeout(timer) }
  await writeFile(join(dir, 'runtime.log'), output)
  console.log(`Space page paint evidence: ${dir}`)
  const report = JSON.parse(await readFile(join(dir, 'result.json'), 'utf8').catch(error => {
    throw new Error(`Missing paint report: ${output.slice(-4000)}`, { cause: error })
  }))
  assert.equal(code, 0, report.error)
  assert.equal(report.passed, true)
  assert.equal(report.crashes.length, 0)
  assert(report.samples.length >= report.spaceCount * 2)
  assert(report.samples.every(sample => sample.paintedFraction > 0.2))
  assert.equal(report.completedSwitches, report.cycles)
  assert.equal(report.switches.length, report.cycles)
  for (const [index, transition] of report.switches.entries()) {
    assert.notEqual(transition.fromIndex, transition.toIndex)
    assert.notEqual(transition.fromWindowId, transition.toWindowId)
    if (index > 0) assert.equal(transition.fromIndex, report.switches[index - 1].toIndex)
  }
})
