import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'
import process from 'node:process'
import console from 'node:console'
import { setTimeout, clearTimeout } from 'node:timers'
import test from 'node:test'

const require = createRequire(import.meta.url)
const radius = resolve(import.meta.dirname, '../..')

async function exactEngine() {
  const requested = process.env.RADIUS_CREDENTIAL_LIBRARY_ELECTRON
  assert.ok(requested && isAbsolute(requested), 'An absolute newly built engine is required')
  assert.ok(!requested.split('/').includes('electron-current'), 'Mutable lane selectors are forbidden')
  return realpath(requested)
}

function cleanEnvironment(env) {
  for (const key of ['ELECTRON_RUN_AS_NODE', 'ELECTRON_OVERRIDE_DIST_PATH', 'NODE_OPTIONS',
    'DYLD_INSERT_LIBRARIES', 'DYLD_LIBRARY_PATH', 'DYLD_FRAMEWORK_PATH', 'ELECTRON_ENABLE_LOGGING', 'ELECTRON_LOG_FILE']) delete env[key]
  return env
}

async function runGateFixture(gateMode) {
  const engine = await exactEngine()
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'radius-canonical-gate-')))
  const env = { ...process.env, RADIUS_LIBRARY_TEST_DIR: directory, RADIUS_LIBRARY_GATE_MODE: gateMode,
    RADIUS_EXPECTED_ELECTRON_VERSION: require(join(radius, 'package.json')).devDependencies['@sandbox-technologies/electron'],
    NODE_PATH: join(radius, 'node_modules') }
  env.RADIUS_CREDENTIAL_LIBRARY_ELECTRON = engine
  cleanEnvironment(env)
  if (gateMode === 'captured-session-invalid-display') env.CODEX_VIRTUAL_DISPLAY_ID = '0'
  const child = spawn(engine, [
    join(import.meta.dirname, 'fixtures/canonical-library-gate.cjs'), '--use-mock-keychain',
    ...(gateMode !== 'late-all' ? ['--credential-library-testing'] : []),
    ...(gateMode === 'captured-session-invalid-display' ? ['--credential-library-session-testing'] : []),
    `--user-data-dir=${join(directory, 'user-data')}`,
  ], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout.resume()
  child.stderr.resume()
  const timer = setTimeout(() => child.kill('SIGKILL'), 50_000)
  let code
  try { code = await new Promise((done, reject) => { child.once('error', reject); child.once('exit', done) }) }
  finally { clearTimeout(timer) }
  const report = JSON.parse(await readFile(join(directory, 'gate.json'), 'utf8'))
  assert.equal(code, 0, `Gate fixture failed at ${report.stage ?? 'unknown'}`)
  assert.equal(report.passed, true)
  assert.equal(report.gateMode, gateMode)
  if (gateMode === 'captured-session-invalid-display') {
    assert.equal(report.startsLocked, true)
    assert.equal(report.listDenied, true)
    assert.equal(report.migrationDenied, true)
    assert.equal(report.bindingDenied, true)
    assert.equal(report.invalidDisplayPlacement, true)
    assert.equal(report.lockRemainsLocked, true)
  } else {
    assert.equal(report.lateSwitchDenied, true)
    assert.equal(report.sessionAbsent, true)
  }
  assert.equal(report.nativeWindowDenied, true)
  assert.equal(report.noJavaScriptAuthorization, true)
}

test('late JavaScript switches cannot activate the native test-only credential library', {
  skip: (process.env.RADIUS_CREDENTIAL_LIBRARY_E2E !== '1' && !process.env.RADIUS_CREDENTIAL_LIBRARY_ELECTRON) || process.platform !== 'darwin',
  timeout: 60_000,
}, async () => {
  await runGateFixture('late-all')
})

test('late JavaScript session switch cannot activate a native session with the original two startup flags', {
  skip: (process.env.RADIUS_CREDENTIAL_LIBRARY_E2E !== '1' && !process.env.RADIUS_CREDENTIAL_LIBRARY_ELECTRON) || process.platform !== 'darwin',
  timeout: 60_000,
}, async () => {
  await runGateFixture('late-session')
})

test('captured native session starts locked and invalid display placement cannot show a window', {
  skip: (process.env.RADIUS_CREDENTIAL_LIBRARY_E2E !== '1' && !process.env.RADIUS_CREDENTIAL_LIBRARY_ELECTRON) || process.platform !== 'darwin',
  timeout: 60_000,
}, async () => {
  await runGateFixture('captured-session-invalid-display')
})

test('native canonical foundation migrates once, restarts, fills another Profile and survives source deletion', {
  skip: (process.env.RADIUS_CREDENTIAL_LIBRARY_E2E !== '1' && !process.env.RADIUS_CREDENTIAL_LIBRARY_ELECTRON) || process.platform !== 'darwin',
  timeout: 180_000,
}, async () => {
  const engine = await exactEngine()
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'radius-canonical-library-')))
  console.log(`Synthetic canonical-library evidence: ${directory}`)
  let submissions = 0
  const server = createServer((_request, response) => {
    if (_request.method === 'POST') submissions++
    response.setHeader('Content-Type', 'text/html; charset=utf-8')
    response.end('<!doctype html><title>Synthetic login</title><form method="post" action="/never-submit"><label>Username<input name="username" autocomplete="username"></label><label>Password<input name="password" type="password" autocomplete="current-password"></label><button>Sign in</button></form>')
  })
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen))
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const version = require(join(radius, 'package.json')).devDependencies['@sandbox-technologies/electron']
  let identity
  let sourcePath
  try {
    for (const phase of ['seed', 'restart', 'source-deleted']) {
      if (phase === 'source-deleted') {
        assert.ok(sourcePath)
        const sourceRoot = await realpath(sourcePath)
        const local = relative(await realpath(join(directory, 'user-data')), sourceRoot)
        assert.ok(local && !local.startsWith('..') && !local.startsWith('/'), 'Never remove a non-fixture path')
        // Only the source Profile created by this test, after its process exited.
        await rm(sourceRoot, { recursive: true, force: false })
      }
      const env = { ...process.env, RADIUS_LIBRARY_TEST_DIR: directory,
        RADIUS_LIBRARY_TEST_PHASE: phase, RADIUS_LIBRARY_TEST_URL: `http://127.0.0.1:${address.port}/login`,
        RADIUS_EXPECTED_ELECTRON_VERSION: version, NODE_PATH: join(radius, 'node_modules') }
      env.RADIUS_CREDENTIAL_LIBRARY_ELECTRON = engine
      cleanEnvironment(env)
      const child = spawn(engine, [
        join(import.meta.dirname, 'fixtures/canonical-library-lifecycle.cjs'), '--credential-library-testing', '--use-mock-keychain',
        `--user-data-dir=${join(directory, 'user-data')}`,
      ], { env, stdio: ['ignore', 'pipe', 'pipe'] })
      child.stdout.resume()
      child.stderr.resume()
      const timer = setTimeout(() => child.kill('SIGKILL'), 50_000)
      let code
      try { code = await new Promise((done, reject) => { child.once('error', reject); child.once('exit', done) }) }
      finally { clearTimeout(timer) }
      const report = JSON.parse(await readFile(join(directory, `${phase}.json`), 'utf8'))
      assert.equal(code, 0, `${phase} failed at ${report.stage ?? 'unknown'}`)
      assert.equal(report.passed, true)
      assert.equal(report.crossProfileFill, true)
      assert.equal(report.nativeSemanticPathsDenied, true)
      assert.equal(report.productionReady, false, 'A mock-keychain proof never establishes production readiness')
      const current = { libraryId: report.libraryId, credentialId: report.credentialId }
      if (!identity) { identity = current; sourcePath = report.sourcePath }
      else assert.deepEqual(current, identity, 'Canonical identity must survive restart and source deletion')
    }
    assert.equal(submissions, 0, 'Credential fill must never implicitly submit')
  } finally { await new Promise(resolveClose => server.close(resolveClose)) }
})
