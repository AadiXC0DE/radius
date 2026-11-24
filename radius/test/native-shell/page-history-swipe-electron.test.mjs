import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import process from 'node:process'
import console from 'node:console'
import { setTimeout, clearTimeout } from 'node:timers'

test('native page history swipes defer to Chromium scrolling and overscroll policy', {
  // Exercises only the Electron fork (RenderWidgetHostViewCocoa history swipes,
  // clipping and the browserTabSession viewport API); no Radius code runs. It
  // belongs with the fork's own tests, so app CI skips it.
  skip: process.env.CI ? 'Electron fork behavior; run it in the fork, not in Radius CI'
    : process.platform !== 'darwin' || !process.env.RADIUS_ELECTRON_EXEC_PATH || !process.env.CODEX_VIRTUAL_DISPLAY_ID,
  timeout: 70_000,
}, async () => {
  const dir = await mkdtemp(join(process.env.RADIUS_HISTORY_OUTPUT ?? tmpdir(), 'page-history-swipe-'))
  // RADIUS_ELECTRON_NODE_HEADERS is the name the other native probes (and CI) use.
  const headers = process.env.RADIUS_ELECTRON_NODE_HEADERS || process.env.RADIUS_NODE_HEADERS
  assert(headers, 'Use the exact Electron lane Node headers (RADIUS_ELECTRON_NODE_HEADERS)')
  execFileSync('/usr/bin/clang++', ['-std=c++17', '-shared', '-fPIC', '-undefined', 'dynamic_lookup', '-fobjc-arc',
    '-framework', 'AppKit', '-I', headers,
    join(import.meta.dirname, 'fixtures/page-history-swipe-probe.mm'), '-o', join(dir, 'probe.node')])
  const env = { ...process.env, RADIUS_HISTORY_TEST_DIR: dir, BROWSER_SHELL_SUPPRESS_WINDOW_ACTIVATION: '1' }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(process.env.RADIUS_ELECTRON_EXEC_PATH,
    [join(import.meta.dirname, 'fixtures/page-history-swipe-electron.cjs'), '--use-mock-keychain', '--disable-background-networking'],
    { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', data => { output += data })
  child.stderr.on('data', data => { output += data })
  const timer = setTimeout(() => child.kill('SIGTERM'), 55000)
  let code
  try { code = await new Promise((done, fail) => { child.once('exit', done); child.once('error', fail) }) }
  finally { clearTimeout(timer) }
  await writeFile(join(dir, 'runtime.log'), output)
  const report = JSON.parse(await readFile(join(dir, 'result.json'), 'utf8').catch(error => {
    throw new Error(`Missing report in ${dir}: ${output.slice(-4000)}`, { cause: error })
  }))
  console.log(`Page history swipe evidence: ${dir}`)
  assert.equal(code, 0, JSON.stringify(report))
  assert.equal(report.passed, true, JSON.stringify(report))
  assert(report.cases.includes('nested-horizontal-scroll-wins'))
  assert(report.cases.includes('css-overscroll-contain'))
})
