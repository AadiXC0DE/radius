import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import process from 'node:process'
import console from 'node:console'
import { setTimeout, clearTimeout } from 'node:timers'

test('native tab closes keep the sidebar viewport and row reflow synchronized', {
  skip: process.platform !== 'darwin' || !process.env.RADIUS_ELECTRON_EXEC_PATH
    || !process.env.CODEX_VIRTUAL_DISPLAY_ID || !process.env.RADIUS_ELECTRON_NODE_HEADERS,
  timeout: 90_000,
}, async () => {
  const radius = resolve(import.meta.dirname, '../..')
  const native = join(radius, 'native/macos-native-browser-shell')
  const output = await mkdtemp(join(process.env.RADIUS_TAB_CLOSE_OUTPUT ?? tmpdir(), 'tab-close-layout-'))
  const headers = process.env.RADIUS_ELECTRON_NODE_HEADERS
  await copyFile(process.env.RADIUS_TAB_CLOSE_LIBRARY ?? join(native, 'build/Release/libRadiusNativeTabs.dylib'),
    join(output, 'libRadiusNativeTabs.dylib'))
  execFileSync('/usr/bin/clang++', ['-std=c++20', '-shared', '-fPIC', '-undefined', 'dynamic_lookup', '-fobjc-arc',
    '-framework', 'AppKit', '-framework', 'QuartzCore', '-I', headers,
    join(native, 'src/native_browser_shell_bridge.mm'), '-L', output, '-lRadiusNativeTabs', '-Wl,-rpath,@loader_path',
    '-o', join(output, 'native_browser_shell_bridge.node')])
  execFileSync('/usr/bin/clang++', ['-std=c++17', '-shared', '-fPIC', '-undefined', 'dynamic_lookup', '-fobjc-arc',
    '-framework', 'AppKit', '-I', headers, join(radius, 'test/profiles/fixtures/space-controls-probe.mm'),
    '-o', join(output, 'controls.node')])
  const env = { ...process.env, RADIUS_TAB_CLOSE_RUN_DIR: output, RADIUS_SPACES_TEST_DIR: output,
    ELECTRON_EARLY_REGISTER_SCHEMES: JSON.stringify([{ scheme: 'radius', privileges: { standard: true, secure: true } }]) }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(resolve(env.RADIUS_ELECTRON_EXEC_PATH),
    [join(import.meta.dirname, 'fixtures/tab-close-layout-electron.cjs'), '--use-mock-keychain', '--disable-background-networking'],
    { cwd: radius, env, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  const append = data => { log = (log + data).slice(-64000) }
  child.stdout.on('data', append); child.stderr.on('data', append)
  const timer = setTimeout(() => child.kill('SIGTERM'), 75_000)
  let code
  try { code = await new Promise((done, fail) => { child.once('exit', done); child.once('error', fail) }) }
  finally { clearTimeout(timer) }
  await writeFile(join(output, 'runtime.log'), log)
  console.log(`Tab close layout evidence: ${output}`)
  const report = JSON.parse(await readFile(join(output, 'result.json'), 'utf8'))
  assert.equal(code, 0, JSON.stringify(report))
  assert.equal(report.passed, true)
  assert.equal(report.cases.length, 4)
})
