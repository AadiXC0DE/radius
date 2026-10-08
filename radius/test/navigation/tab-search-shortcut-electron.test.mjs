import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { setTimeout, clearTimeout } from 'node:timers'
import { log } from 'node:console'
import test from 'node:test'

test('Search Tabs commands enter the native omnibox without a footer chevron', {
  skip: !process.env.RADIUS_ELECTRON_EXEC_PATH || !process.env.CODEX_VIRTUAL_DISPLAY_ID,
  timeout: 60_000,
}, async () => {
  const root = resolve(import.meta.dirname, '../..')
  const dir = await mkdtemp(join(tmpdir(), 'radius-tab-search-'))
  const require = createRequire(import.meta.url)
  const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild')
  const modules = {
    startRendererActions: 'renderer/features/navigation/services/renderer-actions-service',
    rendererBrowserShortcutRegistry: 'renderer/lib/shortcuts/renderer-browser-shortcut-registry',
    RendererBrowserShortcutTransport: 'renderer/lib/shortcuts/renderer-browser-shortcut-transport',
    NativeBrowserShellTabSearchService: 'renderer/features/native-shell/native-browser-shell-tab-search-service',
    createTabSearchSubactions: 'renderer/features/navigation/services/renderer-omnibox-tab-search',
    tabSearchAction: 'renderer/features/navigation/services/renderer-omnibox-tab-search',
    getShortcut: 'shared/shortcuts/contracts',
    sanitizeNativeBrowserShellState: 'shared/native-shell/sanitize',
  }
  await esbuild.build({ stdin: {
    contents: Object.entries(modules).map(([name, path]) => `export { ${name} } from './src/${path}'`).join('\n'),
    resolveDir: root,
  }, bundle: true, platform: 'node', format: 'cjs', outfile: join(dir, 'routing.cjs'),
  loader: { '.png': 'dataurl' }, external: ['electron'], define: { 'import.meta.env': '{}' },
  tsconfig: join(root, 'tsconfig.test.json') })
  assert(process.env.RADIUS_NODE_HEADERS)
  execFileSync('/usr/bin/clang++', ['-std=c++17', '-shared', '-fPIC', '-undefined', 'dynamic_lookup', '-fobjc-arc',
    '-framework', 'AppKit', '-I', process.env.RADIUS_NODE_HEADERS,
    join(root, 'test/profiles/fixtures/space-controls-probe.mm'), '-o', join(dir, 'controls.node')])
  const env = { ...process.env, RADIUS_SPACES_TEST_DIR: dir, RADIUS_TAB_SEARCH_ROOT: root,
    BROWSER_SHELL_SUPPRESS_WINDOW_ACTIVATION: '1',
    ELECTRON_EARLY_REGISTER_SCHEMES: JSON.stringify([{ scheme: 'radius', privileges: { standard: true, secure: true } }]) }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(resolve(env.RADIUS_ELECTRON_EXEC_PATH), [
    join(import.meta.dirname, 'fixtures/tab-search-shortcut-electron.cjs'), '--use-mock-keychain', '--disable-background-networking',
  ], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.on('data', chunk => { output += chunk })
  const timer = setTimeout(() => child.kill('SIGTERM'), 40_000)
  let code
  try { code = await new Promise((done, fail) => { child.once('error', fail); child.once('exit', done) }) }
  finally { clearTimeout(timer) }
  await writeFile(join(dir, 'runtime.log'), output)
  log(`Search Tabs native evidence: ${dir}`)
  const report = JSON.parse(await readFile(join(dir, 'result.json'), 'utf8').catch(error => {
    throw new Error(`No runtime result: ${output.slice(-4000)}`, { cause: error })
  }))
  assert.equal(code, 0, JSON.stringify(report))
  assert.equal(report.passed, true)
})
