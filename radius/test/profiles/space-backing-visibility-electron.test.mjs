import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import process from 'node:process'
import console from 'node:console'
import { setTimeout, clearTimeout } from 'node:timers'

test('native ordering cannot expose retained Space backing windows', {
  skip: process.platform !== 'darwin' || !process.env.RADIUS_ELECTRON_EXEC_PATH || !process.env.CODEX_VIRTUAL_DISPLAY_ID,
  timeout: 90_000,
}, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'space-backing-visibility-'))
  // N-API only: older cached headers are sufficient; callers can pin another set.
  const headers = process.env.RADIUS_NODE_HEADERS ?? join(homedir(), 'Library/Caches/node-gyp/43.0.0/include/node')
  execFileSync('/usr/bin/clang++', ['-std=c++17', '-shared', '-fPIC', '-undefined', 'dynamic_lookup', '-fobjc-arc',
    '-framework', 'AppKit', '-I', headers, join(import.meta.dirname, 'fixtures/space-activation-guard.mm'),
    '-o', join(dir, 'activation-guard.node')])
  const env = { ...process.env, RADIUS_SPACES_TEST_DIR: dir }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(resolve(env.RADIUS_ELECTRON_EXEC_PATH), [join(import.meta.dirname, 'fixtures/space-backing-visibility-electron.mjs'),
    '--use-mock-keychain', '--disable-background-networking'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', chunk => { output += chunk }); child.stderr.on('data', chunk => { output += chunk })
  const timer = setTimeout(() => child.kill('SIGKILL'), 75_000)
  const code = await new Promise((accept, reject) => { child.once('error', reject); child.once('exit', accept) })
    .finally(() => clearTimeout(timer))
  await writeFile(join(dir, 'runtime.log'), output)
  console.log(`Backing visibility evidence: ${dir}`)
  const result = JSON.parse(await readFile(join(dir, 'result.json'), 'utf8'))
  assert.equal(code, 0, JSON.stringify(result.errors))
  assert.equal(result.passed, true)
  assert.equal(result.checks.length, 48)
  assert.equal(result.backingShowEvents, 0)
  assert.equal(result.lifecycleChecks, 3)
  assert.deepEqual(result.draftChecks, [
    'before-ordering', 'after-ordering', 'after-detachment',
    'after-viewport-detachment', 'after-host-destruction',
  ])
  assert.equal(result.reloadNegativeControlPassed, true)
})
