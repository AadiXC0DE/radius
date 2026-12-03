import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import process from 'node:process'
import { setTimeout, clearTimeout } from 'node:timers'

const require = createRequire(import.meta.url)
const root = resolve(import.meta.dirname, '../..')
const { build } = createRequire(require.resolve('electron-vite'))('esbuild')

test('cold tear-out prioritizes its real native transfer over seven-Space startup', {
  skip: process.env.RADIUS_TEAROUT_E2E !== '1' || process.platform !== 'darwin', timeout: 60_000,
}, async () => {
  const dir = process.env.RADIUS_TEAROUT_TEST_DIR || mkdtempSync(join(tmpdir(), 'radius-cold-handoff-'))
  mkdirSync(dir, { recursive: true })
  const bundle = join(dir, 'fixture.cjs')
  const stubs = {
    'native-browser-shell': `export const getNativeBrowserShellTheme = () => undefined;
      export const getNativeBrowserShellTearOutTargetLayout = () => undefined;
      export const nativeBrowserShellTearOutSource = () => null;
      export const updateNativeBrowserShellTearOutTarget = () => false;`,
    'native-sidebar-overlay-bridge': 'export const getNativeSidebarOverlayBridge = () => ({ setSuppressedForNativeTarget() {} });',
    'profile-space-presentation': `export const profileSpaceHost = window => window;
      export const activeProfileSpaceWindow = window => window;`,
    'native-tab-tearout-preview-bridge': 'export const createNativeTabTearOutPreviewBridge = () => new Proxy({}, { get: () => () => true });',
    'tab-tearout-snapshot': 'export const captureTearOutContentSnapshot = async () => undefined;',
    'native-appearance': 'export const getNativeAppearanceForWindow = () => "dark";',
    'tab-tearout-debug-store': ['getTabTearOutDebugConfig', 'getTabTearOutDebugExport', 'getTabTearOutDebugRuns',
      'resetTabTearOutDebugConfig', 'updateTabTearOutDebugConfig'].map(name => `export const ${name} = () => ({});`).join('\n'),
  }
  await build({ entryPoints: [join(root, 'test/tab-tearout/fixtures/cold-handoff-electron.ts')],
    outfile: bundle, bundle: true, platform: 'node', format: 'cjs', target: 'node22',
    external: ['electron'], tsconfig: join(root, 'tsconfig.test.json'),
    plugins: [{ name: 'visual-adapters-only', setup(builder) {
      builder.onResolve({ filter: /./ }, args => {
        const name = args.path.split('/').at(-1)
        if (name in stubs) return { path: name, namespace: 'visual-stub' }
      })
      builder.onLoad({ filter: /.*/, namespace: 'visual-stub' }, args => ({ contents: stubs[args.path], loader: 'js' }))
    } }],
  })
  const env = { ...process.env, RADIUS_TEAROUT_TEST_DIR: dir, ELECTRON_EARLY_REGISTER_SCHEMES: JSON.stringify([{ scheme: 'radius', privileges: { standard: true, secure: true } }]),
    NODE_PATH: join(root, 'node_modules') }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_OVERRIDE_DIST_PATH
  const child = spawn(process.env.RADIUS_ELECTRON_EXEC_PATH ?? require('electron'), [bundle, '--use-mock-keychain', '--disable-background-networking'], {
    env, stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  child.stdout.on('data', data => { output += data })
  child.stderr.on('data', data => { output += data })
  const timer = setTimeout(() => child.kill('SIGKILL'), 50_000)
  const status = await new Promise((resolveExit, reject) => { child.once('error', reject); child.once('exit', resolveExit) })
  clearTimeout(timer)
  writeFileSync(join(dir, 'electron.log'), output)
  assert.equal(status, 0, output)
  const report = JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8'))
  assert.equal(status, 0, report.error || output)
  assert.equal(report.passed, true)
  assert.equal(report.destinationTabCount, 1)
  assert.equal(report.sourceTabCount, 0)
  assert.deepEqual(report.warnings, [])
})
