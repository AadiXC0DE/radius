import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import test from 'node:test'
import { clearTimeout, setTimeout } from 'node:timers'

test('rebuilt native tab rows and grouped split members rename through double-click and context menus', {
  skip: process.platform !== 'darwin' || !process.env.RADIUS_ELECTRON_EXEC_PATH,
  timeout: 30_000,
}, async () => {
  const runDir = process.env.RADIUS_INLINE_RENAME_RUN_DIR
    ? resolve(process.env.RADIUS_INLINE_RENAME_RUN_DIR)
    : await mkdtemp(join(tmpdir(), 'radius-inline-rename-'))
  await mkdir(runDir, { recursive: true })
  assert(process.env.RADIUS_ELECTRON_NODE_HEADERS, 'Use headers from the selected Electron lane')
  const compiled = spawnSync('xcrun', ['clang++', '-std=c++20', '-fobjc-arc', '-shared',
    '-undefined', 'dynamic_lookup', '-framework', 'AppKit', '-DNAPI_VERSION=8',
    '-I', process.env.RADIUS_ELECTRON_NODE_HEADERS,
    join(import.meta.dirname, 'fixtures/native-inline-rename-probe.mm'),
    '-o', join(runDir, 'rename-probe.node')], { encoding: 'utf8' })
  assert.equal(compiled.status, 0, compiled.stderr)
  const env = { ...process.env, RADIUS_INLINE_RENAME_RUN_DIR: runDir,
    ELECTRON_EARLY_REGISTER_SCHEMES: JSON.stringify([
      { scheme: 'radius', privileges: { standard: true, secure: true } },
    ]),
    RADIUS_NATIVE_SIDEBAR_PREFERENCES_SUITE: `RadiusInlineRename.${process.pid}` }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(resolve(env.RADIUS_ELECTRON_EXEC_PATH), [
    join(import.meta.dirname, 'fixtures/native-inline-rename-electron.cjs'), '--use-mock-keychain',
  ], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.on('data', chunk => { output += chunk })
  const timer = setTimeout(() => child.kill('SIGTERM'), 20_000)
  let status
  try {
    status = await new Promise((resolveExit, reject) => {
      child.once('error', reject)
      child.once('exit', resolveExit)
    })
  } finally { clearTimeout(timer) }
  await writeFile(join(runDir, 'electron.log'), output)
  assert.equal(status, 0, output.slice(-3000))
  const report = JSON.parse(await readFile(join(runDir, 'result.json'), 'utf8'))
  assert.equal(report.passed, true)
  assert.equal(report.escapeCancelled, true)
  assert.equal(report.noTitleFlash, true)
  assert.equal(report.globalInput, false)
  assert.equal(report.groupedCases.length, 8)
  assert(report.groupedCases.every(result => result.opened && result.committed && result.noTitleFlash))
})
