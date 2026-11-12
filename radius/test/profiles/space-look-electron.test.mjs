import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import process from 'node:process'
import { setTimeout, clearTimeout } from 'node:timers'
import { log } from 'node:console'
import test from 'node:test'

test('Space settings actions persist, reorder, and repaint the real native browser', {
  skip: !process.env.RADIUS_ELECTRON_EXEC_PATH || !process.env.CODEX_VIRTUAL_DISPLAY_ID,
  timeout: 60_000,
}, async () => {
  const radius = resolve(import.meta.dirname, '../..')
  const dir = await mkdtemp(join(tmpdir(), 'radius-space-look-'))
  const require = createRequire(import.meta.url)
  const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild')
  for (const [entry, name] of [
    ['src/shared/native-shell/viewport-geometry-controller.ts', 'geometry'],
    ['src/shared/native-shell/sanitize.ts', 'sanitize'],
    ['src/main/features/profiles/registry/space-registry.ts', 'registry'],
    ['src/main/features/settings/space-settings-snapshot.ts', 'snapshot'],
    ['src/main/features/settings/space-settings-actions.ts', 'actions'],
    ['src/main/features/native-shell/space-look-projection.ts', 'look'],
    ['src/main/features/profiles/space-icon-editor.ts', 'icon-editor'],
  ]) await esbuild.build({ entryPoints: [join(radius, entry)], bundle: true, platform: 'node', format: 'cjs',
    outfile: join(dir, `${name}.cjs`), tsconfig: join(radius, 'tsconfig.test.json') })
  assert(process.env.RADIUS_NODE_HEADERS, 'Use the exact Electron lane’s Node headers')
  execFileSync('/usr/bin/clang++', ['-std=c++17', '-shared', '-fPIC', '-undefined', 'dynamic_lookup', '-fobjc-arc',
    '-framework', 'AppKit', '-I', process.env.RADIUS_NODE_HEADERS,
    join(import.meta.dirname, 'fixtures/space-look-controls-probe.mm'), '-o', join(dir, 'controls.node')])
  const env = { ...process.env, RADIUS_SPACES_TEST_DIR: dir, RADIUS_SPACES_ROOT: radius,
    BROWSER_SHELL_SUPPRESS_WINDOW_ACTIVATION: '1', RADIUS_SPACE_LOOK_TEST: '1',
    BROWSER_SHELL_INITIAL_WINDOW_BOUNDS: [process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_X, process.env.CODEX_VIRTUAL_DISPLAY_BOUNDS_Y, 1000, 780].map(value => Math.round(Number(value))).join(','),
    ELECTRON_EARLY_REGISTER_SCHEMES: JSON.stringify([{ scheme: 'radius', privileges: { standard: true, secure: true } }]) }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(resolve(env.RADIUS_ELECTRON_EXEC_PATH), [
    join(import.meta.dirname, 'fixtures/space-look-electron.cjs'), '--use-mock-keychain', '--disable-background-networking',
  ], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.on('data', chunk => { output += chunk })
  const timer = setTimeout(() => child.kill('SIGTERM'), 40_000)
  let code
  try { code = await new Promise((done, fail) => { child.once('error', fail); child.once('exit', done) }) }
  finally { clearTimeout(timer) }
  await writeFile(join(dir, 'runtime.log'), output)
  log(`Space Look evidence: ${dir}`)
  const report = JSON.parse(await readFile(join(dir, 'result.json'), 'utf8').catch(error => {
    throw new Error(`No runtime result: ${output.slice(-4000)}`, { cause: error })
  }))
  assert.equal(code, 0, JSON.stringify(report))
  assert.equal(report.passed, true)
})
