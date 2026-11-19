import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, readFile, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { setTimeout, clearTimeout } from 'node:timers'
import test from 'node:test'

const require = createRequire(import.meta.url)
const radius = resolve(import.meta.dirname, '../..')

for (const scenario of ['empty', 'fresh-profile', 'committed', 'native-written', 'native-confirmed']) {
  test(`installed .34 Space transaction: ${scenario}, real native persistence and restart reconciliation`, {
    skip: process.env.RADIUS_SPACE_JOURNAL_E2E !== '1' || process.platform !== 'darwin',
    timeout: 180_000,
  }, async t => {
    const directory = await realpath(await mkdtemp(join(tmpdir(), `radius-space-native-${scenario}-`)))
    t.diagnostic(`Synthetic evidence retained: ${directory}`)
    const { build } = createRequire(require.resolve('electron-vite'))('esbuild')
    const bundle = join(directory, 'fixture.cjs')
    await build({
      entryPoints: [join(import.meta.dirname, 'fixtures/space-import-native-electron.ts')],
      outfile: bundle, bundle: true, platform: 'node', format: 'cjs', target: 'node22',
      external: ['electron'], tsconfig: join(radius, 'tsconfig.test.json'),
    })
    const version = require(join(radius, 'package.json')).devDependencies['@sandbox-technologies/electron']
    assert.equal(version, '44.2.0-sandbox.2.0.34', 'This baseline is pinned to the installed .34 runtime')
    const executable = await realpath(require('electron'))
    t.diagnostic(`Installed binary: ${executable}`)
    await mkdir(join(directory, 'home'), { mode: 0o700 })
    await mkdir(join(directory, 'tmp'), { mode: 0o700 })
    const startsEmpty = scenario === 'empty' || scenario === 'fresh-profile'
    for (const phase of startsEmpty ? ['attempt', 'restart', 'repeat'] : ['baseline', 'attempt', 'restart', 'repeat']) {
      // Do not inherit provider, harness, browser-source or Electron override env.
      const env = {
        PATH: process.env.PATH, LANG: 'en_US.UTF-8', HOME: join(directory, 'home'), TMPDIR: join(directory, 'tmp'),
        NODE_PATH: join(radius, 'node_modules'),
        ELECTRON_EARLY_REGISTER_SCHEMES: JSON.stringify([{ scheme: 'radius', privileges: { standard: true, secure: true } }]),
        RADIUS_SPACE_NATIVE_DIR: directory, RADIUS_SPACE_NATIVE_PHASE: phase,
        RADIUS_SPACE_NATIVE_SCENARIO: scenario, RADIUS_EXPECTED_ELECTRON_VERSION: version,
      }
      const child = spawn(executable, [bundle, '--use-mock-keychain'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
      child.stdout.resume()
      child.stderr.resume()
      let timedOut = false
      const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL') }, 35_000)
      let exit
      try {
        exit = await new Promise((done, reject) => {
          child.once('error', reject)
          child.once('exit', (code, signal) => done({ code, signal }))
        })
      } finally { clearTimeout(timer) }
      assert.equal(timedOut, false, `${scenario}/${phase} timed out`)
      const report = JSON.parse(await readFile(join(directory, `${phase}.json`), 'utf8'))
      const crash = phase === 'attempt' && ['native-written', 'native-confirmed'].includes(scenario)
      assert.equal(exit.signal, crash ? 'SIGKILL' : null, JSON.stringify(report))
      assert.equal(exit.code, crash ? null : 0, JSON.stringify(report))
      assert.equal(report.passed, true, JSON.stringify(report))
      assert.equal(report.electron, version)
      assert.equal(report.mockKeychain, true)
      assert.equal(report.createdWindows, 0)
      assert.equal(report.blockedRequests, 0)
      assert.equal(report.nativePowerLossDurabilityVerified, false)
      assert.equal(report.productionBootstrapVerified, false)
      if (startsEmpty && phase === 'attempt') {
        assert.equal(report.emptyObservation.rawIsNull, true)
        assert.equal(report.emptyObservation.exactEmptyObject, false)
        assert.equal(report.emptyObservation.afterProfileWebUiInitializationIsNull, true)
        assert.equal(report.nativeWrites, 1, 'No baseline native seed may precede the first import')
        assert.equal(report.nativeWindowCount, 1)
      }
      if (crash) {
        assert.equal(report.checkpoint, scenario, 'A timeout or unrelated crash is not fault-injection evidence')
        assert.equal(report.journalPhase, scenario === 'native-written' ? 'writing-native' : 'native-confirmed')
        assert.equal(report.nativeWindowCount, 2)
      }
      if (phase === 'restart' || phase === 'repeat') {
        assert.equal(report.nativeWrites, 0)
        if (scenario === 'committed' || startsEmpty) assert.equal(report.outcome, 'committed')
        if (scenario === 'native-written') assert.notEqual(report.outcome, 'committed')
        t.diagnostic(`${phase}: native=${report.nativeState}, recovery=${report.outcome}, windows=${report.nativeWindowCount}, writes=${report.nativeWrites}`)
      }
    }
  })
}
