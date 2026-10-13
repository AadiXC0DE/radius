import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import process from 'node:process'
import { setTimeout, clearTimeout } from 'node:timers'
import { log } from 'node:console'
import test from 'node:test'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild')

test('closing either terminal split restores real Ghostty input when the native snapshot wins the close race', {
  skip: process.platform !== 'darwin' || !process.env.RADIUS_ELECTRON_EXEC_PATH,
  timeout: 60_000,
}, async () => {
  const radius = resolve(import.meta.dirname, '../..')
  const runDir = await mkdtemp(join(tmpdir(), 'radius-terminal-split-focus-'))
  const source = await readFile(join(radius, 'src/renderer/features/tabs/hooks/use-contentview-runtime.ts'), 'utf8')
  const callbacks = [
    ['tryFocusActiveContentView', '\n  const scheduleActiveContentViewFocus'],
    ['scheduleActiveContentViewFocus', '\n  React.useEffect('],
    ['reconcileNativeWindowHandles', '\n  foldCommittedNativeSnapshotRef.current ='],
  ].map(([name, marker]) => {
    const start = source.indexOf(`  const ${name} = React.useCallback(`)
    const end = source.indexOf(marker, start)
    assert(start >= 0 && end > start, name)
    return source.slice(start, end)
  })
  await writeFile(join(runDir, 'runtime.js'), ts.transpileModule(callbacks.join('\n'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText)
  const bundled = await build({
    absWorkingDir: radius, bundle: true, write: false, platform: 'browser', format: 'iife', globalName: 'focusHelpers',
    tsconfig: 'tsconfig.web.json',
    stdin: { resolveDir: radius, contents: `
      export * from './src/renderer/features/tabs/lib/terminal-contentview-focus';
      export * from './src/renderer/features/tabs/lib/terminal-activation-focus';
      export * from './src/renderer/features/tabs/lib/active-guest-focus';
      export * from './src/renderer/features/tabs/lib/tab-slots';
      export * from './src/renderer/features/navigation/lib/browser-focus-intent';
      export * from './src/renderer/features/tabs/runtime/renderer-native-tab-handle-reconciliation';
    ` },
  })
  await writeFile(join(runDir, 'helpers.js'), bundled.outputFiles[0].text)
  const artifact = await readFile(join(radius, '../packages/ghostty-terminal/assets/ghostty-vt.wasm'))
  const page = await build({ absWorkingDir: radius, bundle: true, write: false,
    platform: 'browser', format: 'iife', tsconfig: 'tsconfig.web.json',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'packaged-ghostty-fixture-asset', setup(build) {
      build.onResolve({ filter: /ghostty-vt\.wasm\?url&inline$/ }, () => ({ path: 'ghostty', namespace: 'fixture-asset' }))
      build.onLoad({ filter: /.*/, namespace: 'fixture-asset' }, () => ({
        contents: `export default ${JSON.stringify(`data:application/wasm;base64,${artifact.toString('base64')}`)}`, loader: 'js',
      }))
    } }],
    entryPoints: [join(import.meta.dirname, 'fixtures/terminal-split-focus-page.tsx')] })
  await writeFile(join(runDir, 'page.html'), `<div id="root"></div><script>${page.outputFiles[0].text.replaceAll('</script', '<\\/script')}</script>`)
  const headers = process.env.RADIUS_ELECTRON_NODE_HEADERS
  assert(headers, 'Pass headers from the exact selected Electron checkout')
  const compiled = spawnSync('xcrun', ['clang++', '-std=c++20', '-fobjc-arc', '-shared', '-undefined', 'dynamic_lookup',
    '-framework', 'AppKit', '-DNAPI_VERSION=8', '-I', headers,
    join(import.meta.dirname, 'fixtures/native-keyboard-window-probe.mm'), '-o', join(runDir, 'window-probe.node')], { encoding: 'utf8' })
  assert.equal(compiled.status, 0, compiled.stderr)
  const env = { ...process.env, RADIUS_TERMINAL_SPLIT_FOCUS_RUN_DIR: runDir }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(resolve(env.RADIUS_ELECTRON_EXEC_PATH), [join(import.meta.dirname,
    'fixtures/native-terminal-split-focus-electron.cjs'), '--use-mock-keychain'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.on('data', chunk => { output += chunk })
  const timer = setTimeout(() => child.kill('SIGTERM'), 45_000)
  let status
  try { status = await new Promise((resolveExit, reject) => {
    child.once('error', reject); child.once('exit', resolveExit)
  }) } finally { clearTimeout(timer) }
  await writeFile(join(runDir, 'electron.log'), output)
  assert.equal(status, 0, `${runDir}\n${output.slice(-2500)}`)
  const report = JSON.parse(await readFile(join(runDir, 'result.json'), 'utf8'))
  assert.equal(report.passed, true, JSON.stringify(report))
  assert.equal(report.cases.length, 8)
  assert(report.cases.every(entry => entry.data === 'k' && entry.singleSurvivor && entry.closeHandoffs === 1))
  log(`Terminal split focus evidence: ${runDir}`)
})
