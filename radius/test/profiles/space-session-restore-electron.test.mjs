import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import process from 'node:process'
import { setTimeout, clearTimeout } from 'node:timers'

const require = createRequire(import.meta.url)
const radiusRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const dependencyRequire = process.env.RADIUS_TEST_DEPENDENCY_ROOT
  ? createRequire(join(resolve(process.env.RADIUS_TEST_DEPENDENCY_ROOT), 'package.json')) : require
const { build } = createRequire(dependencyRequire.resolve('electron-vite'))('esbuild')

test('every saved inactive Space session stays reachable through startup, update and restart', {
  skip: process.env.RADIUS_SESSION_RESTORE_E2E !== '1' || process.platform !== 'darwin', timeout: 180_000,
}, async () => {
  const dir = process.env.RADIUS_SESSION_TEST_DIR || mkdtempSync(join(tmpdir(), 'radius-session-restore-'))
  mkdirSync(dir, { recursive: true })
  const bundle = join(dir, 'fixture.cjs')
  await build({ entryPoints: [join(radiusRoot, 'test/profiles/fixtures/space-session-restore-renderer.ts')],
    outfile: join(dir, 'renderer.cjs'), bundle: true, platform: 'node', format: 'iife', target: 'es2022',
    external: ['electron'], tsconfig: process.env.RADIUS_TEST_TSCONFIG || join(radiusRoot, 'tsconfig.test.json'),
    nodePaths: process.env.RADIUS_TEST_DEPENDENCY_ROOT ? [join(resolve(process.env.RADIUS_TEST_DEPENDENCY_ROOT), 'node_modules')] : [],
  })
  await build({ entryPoints: [join(radiusRoot, 'test/profiles/fixtures/space-session-restore-electron.ts')],
    outfile: bundle, bundle: true, platform: 'node', format: 'cjs', target: 'node22',
    external: ['electron'], tsconfig: process.env.RADIUS_TEST_TSCONFIG || join(radiusRoot, 'tsconfig.test.json'),
    nodePaths: process.env.RADIUS_TEST_DEPENDENCY_ROOT ? [join(resolve(process.env.RADIUS_TEST_DEPENDENCY_ROOT), 'node_modules')] : [],
    banner: { js: `require('electron').app.setActivationPolicy('accessory'); process.on('uncaughtException', error => { require('node:fs').writeFileSync(require('node:path').join(process.env.RADIUS_SESSION_TEST_DIR, process.env.RADIUS_SESSION_TEST_PHASE + '.json'), JSON.stringify({passed:false,error:String(error.stack || error)})); require('electron').app.exit(1); });` },
    logOverride: { 'empty-import-meta': 'silent' },
    plugins: [{ name: 'isolated-profile-and-monitoring', setup(builder) {
      builder.onResolve({ filter: /(?:^|\/)profile-registry$/ }, () => ({ path: 'test-profile-registry', namespace: 'fixture' }))
      builder.onResolve({ filter: /(?:^|\/)sentry-runtime$/ }, () => ({ path: 'test-sentry-runtime', namespace: 'fixture' }))
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path === 'test-profile-registry'
        ? 'export const getProfileRegistry = () => globalThis.__sessionTestProfileRegistry'
        : 'export const withSentryMain = fn => fn(globalThis.__sessionTestSentry)', loader: 'js' }))
    } }],
  })
  const electron = process.env.RADIUS_ELECTRON_EXEC_PATH || dependencyRequire('electron')
  const version = process.env.RADIUS_EXPECTED_ELECTRON_VERSION ?? require(join(radiusRoot, 'package.json')).devDependencies['@sandbox-technologies/electron']
  for (const phase of ['seed', 'update', 'ordinary']) {
    const env = { ...process.env, RADIUS_SESSION_TEST_ROOT: radiusRoot, RADIUS_SESSION_TEST_DIR: dir,
      RADIUS_SESSION_TEST_PHASE: phase, RADIUS_EXPECTED_ELECTRON_VERSION: version, NODE_PATH: join(radiusRoot, 'node_modules') }
    delete env.ELECTRON_RUN_AS_NODE
    delete env.ELECTRON_OVERRIDE_DIST_PATH
    const child = spawn(electron, [bundle, '--use-mock-keychain', '--disable-background-networking'], {
      env, stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    child.stdout.on('data', data => { output += data })
    child.stderr.on('data', data => { output += data })
    const timeout = setTimeout(() => child.kill('SIGKILL'), 55_000)
    const status = await new Promise((resolveExit, reject) => { child.once('error', reject); child.once('exit', resolveExit) })
    clearTimeout(timeout)
    writeFileSync(join(dir, `${phase}.log`), output)
    const report = JSON.parse(readFileSync(join(dir, `${phase}.json`), 'utf8'))
    assert.equal(status, 0, `${phase}: ${report.error || output}`)
    assert.equal(report.passed, true, JSON.stringify(report))
    assert.deepEqual(report.reachableInactive, report.savedInactive)
    assert.equal(report.logicalRoots, 6)
    assert.equal(report.largeTabs, 99)
    assert.equal(report.largeGroups, 15)
    assert.equal(report.finalFlush, phase === 'seed' ? 'update' : 'quit')
    assert.equal(report.backgroundTabs, phase === 'seed' ? 2 : 3)
    if (phase !== 'ordinary') assert.equal(report.pendingMutationSavedByFlush, true)
    assert.equal(report.events.some(event => event.data?.level === 'error'), false, 'Native persistence must finish without Sentry errors')
  }
})
