import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import process from 'node:process'
import console from 'node:console'
import { setTimeout, clearTimeout } from 'node:timers'

test('native prompts receive pointer clicks above live browser viewports', {
  skip: process.platform !== 'darwin' || !process.env.RADIUS_ELECTRON_EXEC_PATH || !process.env.CODEX_VIRTUAL_DISPLAY_ID,
  timeout: 60_000,
}, async () => {
  const radius = resolve(import.meta.dirname, '../..')
  const native = join(radius, 'native/macos-native-browser-shell')
  const output = await mkdtemp(join(process.env.RADIUS_PROMPT_REVIEW_DIR ?? tmpdir(), 'prompt-pointer-'))
  const nativeConfig = await readFile(join(native, 'build/config.gypi'), 'utf8')
  const headersRoot = nativeConfig.match(/"nodedir":\s*"([^"]+)"/)?.[1]
  const headers = process.env.RADIUS_ELECTRON_NODE_HEADERS || (headersRoot && join(headersRoot, 'include/node'))
  assert(headers, 'Build the native addon or supply RADIUS_ELECTRON_NODE_HEADERS')
  await copyFile(process.env.RADIUS_PROMPT_LIBRARY ?? join(native, 'build/Release/libRadiusNativeTabs.dylib'), join(output, 'libRadiusNativeTabs.dylib'))
  execFileSync('/usr/bin/clang++', ['-std=c++20', '-shared', '-fPIC', '-undefined', 'dynamic_lookup', '-fobjc-arc',
    '-framework', 'AppKit', '-framework', 'QuartzCore', '-I', headers,
    join(native, 'src/native_browser_shell_bridge.mm'), '-L', output, '-lRadiusNativeTabs', '-Wl,-rpath,@loader_path',
    '-o', join(output, 'native_browser_shell_bridge.node')])
  execFileSync('/usr/bin/clang++', ['-std=c++17', '-shared', '-fPIC', '-undefined', 'dynamic_lookup', '-fobjc-arc',
    '-framework', 'AppKit', '-I', headers, join(radius, 'test/profiles/fixtures/space-controls-probe.mm'),
    '-o', join(output, 'controls.node')])
  const env = { ...process.env, RADIUS_SPACES_TEST_DIR: output, RADIUS_PROMPT_OUTPUT: output,
    BROWSER_SHELL_SUPPRESS_WINDOW_ACTIVATION: '1',
    ELECTRON_EARLY_REGISTER_SCHEMES: JSON.stringify([{ scheme: 'radius', privileges: { standard: true, secure: true } }]) }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(resolve(env.RADIUS_ELECTRON_EXEC_PATH), [join(import.meta.dirname, 'fixtures/password-prompt-pointer-electron.cjs'),
    '--use-mock-keychain', '--disable-background-networking'], { cwd: radius, env, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  const append = data => { log = (log + data).slice(-32_000) }
  child.stdout.on('data', append); child.stderr.on('data', append)
  const timer = setTimeout(() => child.kill('SIGTERM'), 45_000)
  let code
  try { code = await new Promise((done, fail) => { child.once('exit', done); child.once('error', fail) }) }
  finally { clearTimeout(timer) }
  await writeFile(join(output, 'runtime.log'), log)
  const report = JSON.parse(await readFile(join(output, 'result.json'), 'utf8'))
  console.log(`Prompt pointer evidence: ${output}`)
  assert.equal(code, 0, JSON.stringify(report))
  assert.equal(report.passed, true)
})
