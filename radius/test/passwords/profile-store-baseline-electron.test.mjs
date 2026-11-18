import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import console from 'node:console'
import { setTimeout, clearTimeout } from 'node:timers'
import test from 'node:test'

const require = createRequire(import.meta.url)
const radius = resolve(import.meta.dirname, '../..')

test('installed Electron preserves synthetic profile passwords across restart without sharing Profiles', {
  skip: process.env.RADIUS_PASSWORD_BASELINE_E2E !== '1' || process.platform !== 'darwin',
  timeout: 120_000,
}, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'radius-password-profile-baseline-'))
  console.log(`Isolated synthetic baseline: ${directory}`)
  const { build } = createRequire(require.resolve('electron-vite'))('esbuild')
  const bundle = join(directory, 'fixture.cjs')
  await build({
    entryPoints: [join(import.meta.dirname, 'fixtures/profile-store-baseline.ts')],
    outfile: bundle, bundle: true, platform: 'node', format: 'cjs',
    target: 'node22', external: ['electron'], tsconfig: join(radius, 'tsconfig.test.json'),
  })
  const version = require(join(radius, 'package.json')).devDependencies['@sandbox-technologies/electron']
  for (const phase of ['seed', 'restart']) {
    const env = { ...process.env, RADIUS_PASSWORD_BASELINE_DIR: directory,
      RADIUS_PASSWORD_BASELINE_PHASE: phase, RADIUS_EXPECTED_ELECTRON_VERSION: version,
      NODE_PATH: join(radius, 'node_modules') }
    delete env.ELECTRON_RUN_AS_NODE
    delete env.ELECTRON_OVERRIDE_DIST_PATH
    const child = spawn(require('electron'), [bundle, '--use-mock-keychain'], {
      env, stdio: ['ignore', 'pipe', 'pipe'],
    })
    // Drain diagnostics without recording potential native data in test output.
    child.stdout.resume()
    child.stderr.resume()
    const timer = setTimeout(() => child.kill('SIGKILL'), 50_000)
    let code
    try { code = await new Promise((done, reject) => { child.once('error', reject); child.once('exit', done) }) }
    finally { clearTimeout(timer) }
    const report = JSON.parse(await readFile(join(directory, `${phase}.json`), 'utf8'))
    assert.equal(code, 0, `${phase} native baseline failed at ${report.stage ?? 'unknown'}`)
    assert.equal(report.passed, true, JSON.stringify(report))
    assert.equal(report.sourceCount, 1)
    assert.equal(report.otherProfileCount, 0)
    assert.equal(report.metadataOnly, true)
    assert.equal(report.mockKeychain, true)
    assert.equal(report.canonicalLibraryVerified, false)
  }
  console.log(`Synthetic profile-store baseline evidence: ${directory}`)
})
