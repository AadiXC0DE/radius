import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { tmpdir } from 'node:os'
import { homedir } from 'node:os'
import { setTimeout, clearTimeout } from 'node:timers'

test('native Space dots switch isolated retained Profile runtimes through the production command route', {
  skip: !process.env.RADIUS_ELECTRON_EXEC_PATH || !process.env.CODEX_VIRTUAL_DISPLAY_ID, timeout: 100_000,
}, async () => {
  const radius = resolve(import.meta.dirname, '../..')
  const dir = await mkdtemp(join(process.env.RADIUS_SPACES_OUTPUT ?? tmpdir(), 'spaces-runtime-'))
  const require = createRequire(import.meta.url)
  const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild')
  for (const [entry, name] of [
    ['src/main/features/profiles/window-manager/profile-spaces.ts', 'spaces'],
    ['src/main/features/profiles/window-manager/register-profile-space-ipc.ts', 'ipc'],
    ['src/renderer/features/native-shell/native-browser-shell-intents.ts', 'intents'],
    ['src/preload/features/profiles/api.ts', 'preload'],
    ['src/main/features/native-shell/native-space-command-router.ts', 'space-commands'],
  ]) await esbuild.build({ entryPoints: [join(radius, entry)], bundle: true, platform: 'node', format: 'cjs',
    outfile: join(dir, `${name}.cjs`), external: ['electron'], define: { 'import.meta.env': '{}' },
    tsconfig: join(radius, 'tsconfig.test.json') })
  execFileSync('/usr/bin/clang++', ['-std=c++17', '-shared', '-fPIC', '-undefined', 'dynamic_lookup', '-fobjc-arc',
    '-framework', 'AppKit', '-I', process.env.RADIUS_NODE_HEADERS ?? join(homedir(), 'Library/Caches/node-gyp/44.2.0/include/node'),
    join(import.meta.dirname, 'fixtures/space-controls-probe.mm'), '-o', join(dir, 'controls.node')])
  const native = join(radius, 'native/macos-native-browser-shell')
  await copyFile(process.env.RADIUS_SPACES_NATIVE_BRIDGE ?? join(native, 'build/Release/native_browser_shell_bridge.node'), join(dir, 'native_browser_shell_bridge.node'))
  await copyFile(process.env.RADIUS_SPACES_NATIVE_LIBRARY ?? join(native, 'build/Release/libRadiusNativeTabs.dylib'), join(dir, 'libRadiusNativeTabs.dylib'))
  if (process.env.RADIUS_SPACES_SETTINGS_BRIDGE) await copyFile(process.env.RADIUS_SPACES_SETTINGS_BRIDGE, join(dir, 'macos_settings_bridge.node'))
  const env = { ...process.env, RADIUS_SPACES_TEST_DIR: dir,
    BROWSER_SHELL_SUPPRESS_WINDOW_ACTIVATION: '1',
    RADIUS_SPACES_STATE_FIXTURE: join(native, 'src/swift/Tests/RadiusNativeTabsTests/Fixtures/native-shell-protocol-state.generated.json'),
    ELECTRON_EARLY_REGISTER_SCHEMES: JSON.stringify([{ scheme: 'radius', privileges: { standard: true, secure: true } }]) }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.BROWSER_SHELL_KEEP_WINDOWS_HIDDEN
  const child = spawn(resolve(env.RADIUS_ELECTRON_EXEC_PATH), [join(import.meta.dirname, 'fixtures/profile-spaces-electron.cjs'),
    '--use-mock-keychain', '--disable-background-networking'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  const append = chunk => { output = (output + chunk).slice(-64_000) }
  child.stdout.on('data', append)
  child.stderr.on('data', append)
  const timer = setTimeout(() => child.kill('SIGTERM'), 85_000)
  let code
  try { code = await new Promise((resolveExit, reject) => { child.once('error', reject); child.once('exit', resolveExit) }) }
  finally { clearTimeout(timer) }
  await writeFile(join(dir, 'runtime.log'), output)
  const report = JSON.parse(await readFile(join(dir, 'result.json'), 'utf8').catch(error => {
    throw new Error(`Missing result in ${dir}\n${output.slice(-4000)}`, { cause: error })
  }))
  console.log(`Spaces integration evidence: ${dir}`)
  assert.equal(code, 0, JSON.stringify(report.errors))
  assert.equal(report.passed, true)
  if (process.env.RADIUS_SPACES_FLOATING === '1') {
    assert.equal(report.floatingSidebarChecks.length, 6)
    for (const sidebar of report.floatingSidebarChecks) {
      assert.equal(sidebar.x, 6)
      assert.equal(sidebar.width, 266)
      assert.equal(sidebar.height, 688)
      assert.equal(sidebar.alpha, 1)
      assert.equal(sidebar.hidden, false)
    }
  }
  assert.equal(report.cases.filter(entry => entry.name === 'native-transition-prepared').length, process.env.RADIUS_SPACES_CAPTURE ? 10 : 8)
  assert(report.cases.some(entry => entry.name === 'rapid-reversal-completes-without-stale-overlay'))
  assert(report.cases.some(entry => entry.name === 'stable-membership-and-singleton-creation-entry'))
  assert.equal(report.cases.length, (process.env.RADIUS_SPACES_SETTINGS_BRIDGE ? 25 : 24) + (process.env.RADIUS_SPACES_CAPTURE ? 2 : 0))
  if (process.env.RADIUS_SPACES_CAPTURE) {
    const { geometry, ready, manifest } = report.motionCapture
    assert.equal(manifest.valid, true, JSON.stringify(manifest.failureReasons))
    assert.deepEqual(manifest.failureReasons, [])
    assert.equal(Number(ready.windowID), geometry.windowID)
    assert.equal(manifest.targetWindowID, geometry.windowID)
    assert.equal(manifest.privacyMode, 'desktop-independent-window-exact-sidebar-source-rect')
    const start = BigInt(report.motionEvent.receivedMonotonicNs)
    const frames = (await readFile(join(dir, 'capture/frames.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line))
      .filter(frame => frame.status === 'complete' && BigInt(frame.displayTimeNs) >= start)
    for (const frame of frames) {
      assert.equal(frame.geometryRevision, geometry.revision)
      assert.deepEqual(frame.validPixelRect, { x: 0, y: 0,
        width: geometry.rect.width * geometry.devicePixelRatio,
        height: geometry.rect.height * geometry.devicePixelRatio })
    }
    // A prepared overlay alone used to pass while expiring before show().
    // Require delivered pixel changes through the actual window handoff.
    assert(new Set(frames.map(frame => frame.contentHash)).size >= 4,
      'Space handoff must deliver multiple intermediate sidebar frames, not only its endpoints')
  }
})
