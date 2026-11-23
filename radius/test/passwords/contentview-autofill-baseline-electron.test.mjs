import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { setTimeout, clearTimeout } from 'node:timers'
import test from 'node:test'
const require = createRequire(import.meta.url)
const radius = resolve(import.meta.dirname, '../..')

test('installed .34 native ContentView fills an isolated synthetic local-profile login', {
  skip: process.env.RADIUS_AUTOFILL_BASELINE_E2E !== '1', timeout: 90_000,
}, async t => {
  assert.ok(process.env.CODEX_VIRTUAL_DISPLAY_ID, 'Run through the virtual-display skill wrapper')
  const directory = await mkdtemp(join(tmpdir(), 'radius-autofill-baseline-'))
  t.diagnostic(`Synthetic evidence: ${directory}`)
  let submissions = 0
  const server = createServer((request, response) => {
    if (request.method === 'POST') submissions++
    response.setHeader('Content-Type', 'text/html; charset=utf-8')
    response.end('<!doctype html><form method="post"><label>Username<input name="username" autocomplete="username"></label><label>Password<input name="password" type="password" autocomplete="current-password"></label><button>Sign in</button></form>')
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  try {
    const address = server.address()
    assert.ok(address && typeof address === 'object')
    const env = { ...process.env, NODE_PATH: join(radius, 'node_modules'),
      RADIUS_AUTOFILL_BASELINE_DIR: directory, RADIUS_AUTOFILL_BASELINE_URL: `http://127.0.0.1:${address.port}/login` }
    delete env.ELECTRON_RUN_AS_NODE
    delete env.ELECTRON_OVERRIDE_DIST_PATH
    const child = spawn(require('electron'), [join(import.meta.dirname, 'fixtures/contentview-autofill-baseline.cjs'), '--use-mock-keychain', `--user-data-dir=${join(directory, 'user-data')}`], {
      env, stdio: ['ignore', 'pipe', 'pipe'],
    })
    child.stdout.resume()
    child.stderr.resume()
    const timer = setTimeout(() => child.kill('SIGKILL'), 60_000)
    let code
    try { code = await new Promise((done, reject) => { child.once('error', reject); child.once('exit', done) }) }
    finally { clearTimeout(timer) }
    const report = JSON.parse(await readFile(join(directory, 'result.json'), 'utf8'))
    assert.equal(code, 0, `Native baseline failed at ${report.stage ?? 'shutdown'}`)
    assert.equal(report.passed, true)
    assert.equal(report.canonicalLibraryVerified, false)
    assert.equal(submissions, 0)
  } finally { await new Promise(done => server.close(done)) }
})
