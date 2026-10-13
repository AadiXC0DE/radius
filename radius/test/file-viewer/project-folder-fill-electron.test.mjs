import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import process from 'node:process'
import console from 'node:console'
import { setTimeout, clearTimeout } from 'node:timers'

test('project folders and file favicons keep filled, readable artwork in real Electron sidebar pixels', {
  skip: !process.env.RADIUS_ELECTRON_EXEC_PATH || !process.env.CODEX_VIRTUAL_DISPLAY_ID,
  timeout: 60_000,
}, async () => {
  const radius = resolve(import.meta.dirname, '../..')
  const native = join(radius, 'native/macos-native-browser-shell')
  const output = await mkdtemp(join(process.env.RADIUS_ICON_REVIEW_DIR ?? tmpdir(), 'folder-runtime-'))
  const iconsEnv = { ...process.env, RADIUS_ICON_REVIEW_DIR: output }
  delete iconsEnv.NODE_TEST_CONTEXT
  execFileSync('pnpm', ['exec', 'tsx', '--tsconfig', 'tsconfig.test.json', '--test', 'test/file-viewer/file-icon.test.ts'],
    { cwd: radius, env: iconsEnv })
  const headers = process.env.RADIUS_NODE_HEADERS ?? join(homedir(), 'Library/Caches/node-gyp/44.2.0/include/node')
  await copyFile(process.env.RADIUS_FOLDER_LIBRARY ?? join(native, 'build/Release/libRadiusNativeTabs.dylib'), join(output, 'libRadiusNativeTabs.dylib'))
  execFileSync('/usr/bin/clang++', ['-std=c++20', '-shared', '-fPIC', '-undefined', 'dynamic_lookup', '-fobjc-arc',
    '-framework', 'AppKit', '-framework', 'QuartzCore', '-I', headers,
    join(native, 'src/native_browser_shell_bridge.mm'), '-L', output, '-lRadiusNativeTabs', '-Wl,-rpath,@loader_path',
    '-o', join(output, 'native_browser_shell_bridge.node')])
  execFileSync('/usr/bin/clang++', ['-std=c++17', '-shared', '-fPIC', '-undefined', 'dynamic_lookup', '-fobjc-arc',
    '-framework', 'AppKit', '-I', headers, join(radius, 'test/profiles/fixtures/space-controls-probe.mm'),
    '-o', join(output, 'controls.node')])
  const env = { ...process.env, RADIUS_SPACES_TEST_DIR: output, RADIUS_FOLDER_OUTPUT: output,
    RADIUS_FOLDER_ADDON: join(output, 'native_browser_shell_bridge.node'), RADIUS_FOLDER_PROBE: join(output, 'controls.node'),
    RADIUS_FOLDER_FIXTURE: join(native, 'src/swift/Tests/RadiusNativeTabsTests/Fixtures/native-shell-protocol-state.generated.json'),
    BROWSER_SHELL_SUPPRESS_WINDOW_ACTIVATION: '1',
    ELECTRON_EARLY_REGISTER_SCHEMES: JSON.stringify([{ scheme: 'radius', privileges: { standard: true, secure: true } }]) }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.BROWSER_SHELL_KEEP_WINDOWS_HIDDEN
  const child = spawn(resolve(env.RADIUS_ELECTRON_EXEC_PATH), [join(import.meta.dirname, 'fixtures/project-folder-fill-electron.cjs'),
    '--use-mock-keychain', '--disable-background-networking'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  const append = data => { log = (log + data).slice(-32_000) }
  child.stdout.on('data', append); child.stderr.on('data', append)
  const timer = setTimeout(() => child.kill('SIGTERM'), 45_000)
  let code
  try { code = await new Promise((resolveExit, reject) => { child.once('exit', resolveExit); child.once('error', reject) }) }
  finally { clearTimeout(timer) }
  await writeFile(join(output, 'runtime.log'), log)
  const report = JSON.parse(await readFile(join(output, 'result.json'), 'utf8'))
  console.log(`Project folder pixel evidence: ${output}`)
  assert.equal(code, 0, JSON.stringify(report))
  assert.equal(report.passed, true)
  assert.equal(report.samples.length, 4)
  for (const sample of report.samples) {
    assert.equal(sample.filled, true, JSON.stringify(sample))
    assert.equal(sample.orientationCorrect, true, JSON.stringify(sample))
  }
  assert.equal(report.faviconSamples.length, 48)
  for (const sample of report.faviconSamples) {
    assert.equal(sample.filled, true, JSON.stringify(sample))
    assert.equal(sample.readable, true, JSON.stringify(sample))
  }
})
