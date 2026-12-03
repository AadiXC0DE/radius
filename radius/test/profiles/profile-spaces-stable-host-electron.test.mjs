import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import test from 'node:test'
import process from 'node:process'
import console from 'node:console'
import { setTimeout, clearTimeout } from 'node:timers'

test('retained native spaces page within one visible host without profile window swaps', {
  skip: !process.env.RADIUS_ELECTRON_EXEC_PATH || !process.env.CODEX_VIRTUAL_DISPLAY_ID,
  timeout: 100_000,
}, async () => {
  const radius = resolve(import.meta.dirname, '../..')
  const dir = await mkdtemp(join(process.env.RADIUS_SPACES_OUTPUT ?? tmpdir(), 'stable-host-'))
  const require = createRequire(import.meta.url)
  const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild')
  const ts = require('typescript')
  const main = ts.createSourceFile('main.ts', await readFile(join(radius, 'src/main/index.ts'), 'utf8'), ts.ScriptTarget.Latest, true)
  const reveal = main.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'revealBrowserSpaceWindow')
  assert(reveal)
  await writeFile(join(dir, 'reactivation.cjs'), ts.transpileModule(
    'exports.createReveal = ({ stableProfileWindowEnabled, profileSpaceHost, profileSpaces, showWindowRespectingActivationMode }) => {\n'
      + reveal.getText(main) + '\nreturn revealBrowserSpaceWindow\n}',
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText)
  for (const [entry, name] of [
    ['src/main/features/profiles/window-manager/profile-spaces-controller.ts', 'controller'],
    ['src/main/features/profiles/window-manager/profile-space-shortcuts.ts', 'shortcuts'],
    ['src/main/features/native-shell/native-space-command-router.ts', 'commands'],
  ]) await esbuild.build({ entryPoints: [join(radius, entry)], bundle: true, platform: 'node', format: 'cjs',
    outfile: join(dir, `${name}.cjs`), external: ['electron'], tsconfig: join(radius, 'tsconfig.test.json') })
  // Defaults to the library the native shell build (predev) leaves in place.
  await copyFile(process.env.RADIUS_SPACES_NATIVE_LIBRARY
    ?? join(radius, 'native/macos-native-browser-shell/build/Release/libRadiusNativeTabs.dylib'), join(dir, 'libRadiusNativeTabs.dylib'))
  const includes = process.env.RADIUS_NODE_HEADERS ?? join(homedir(), 'Library/Caches/node-gyp/44.2.0/include/node')
  execFileSync('/usr/bin/clang++', ['-std=c++20', '-shared', '-fPIC', '-undefined', 'dynamic_lookup', '-fobjc-arc',
    '-framework', 'AppKit', '-framework', 'QuartzCore', '-I', includes,
    join(radius, 'native/macos-native-browser-shell/src/native_browser_shell_bridge.mm'),
    '-L', dir, '-lRadiusNativeTabs', '-Wl,-rpath,@loader_path', '-o', join(dir, 'native_browser_shell_bridge.node')])
  execFileSync('/usr/bin/clang++', ['-std=c++17', '-shared', '-fPIC', '-undefined', 'dynamic_lookup', '-fobjc-arc',
    '-framework', 'AppKit', '-I', includes, join(import.meta.dirname, 'fixtures/space-controls-probe.mm'), '-o', join(dir, 'controls.node')])
  const env = { ...process.env, RADIUS_SPACES_TEST_DIR: dir, RADIUS_SPACES_STABLE_HOST: '1',
    RADIUS_SPACES_STATE_FIXTURE: join(radius, 'native/macos-native-browser-shell/src/swift/Tests/RadiusNativeTabsTests/Fixtures/native-shell-protocol-state.generated.json') }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(resolve(env.RADIUS_ELECTRON_EXEC_PATH), [join(import.meta.dirname, 'fixtures/profile-spaces-stable-host-electron.cjs'),
    '--use-mock-keychain', '--disable-background-networking'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  const append = chunk => { output = (output + chunk).slice(-64_000) }
  child.stdout.on('data', append); child.stderr.on('data', append)
  const timer = setTimeout(() => child.kill('SIGTERM'), 85_000)
  let code
  try { code = await new Promise((resolveExit, reject) => { child.once('error', reject); child.once('exit', resolveExit) }) }
  finally { clearTimeout(timer) }
  await writeFile(join(dir, 'runtime.log'), output)
  const report = JSON.parse(await readFile(join(dir, 'result.json'), 'utf8').catch(error => {
    throw new Error(`Missing result: ${dir}\n${output.slice(-3000)}`, { cause: error })
  }))
  console.log(`Stable-host evidence: ${dir}`)
  assert.equal(code, 0, JSON.stringify(report.errors))
  assert.equal(report.passed, true)
  assert.equal(report.preparedBeforeShow, 3)
  assert.equal(report.readyBeforeShow, true)
  assert.equal(report.retainedRuntimeCount, 3, 'Startup retains one runtime per Space')
  assert(report.commands.every(command => !command.createdRuntime), 'Even the first selection reuses a prepared runtime')
  assert.equal(report.windowMutationsDuringSwitch, 0)
  assert.equal(report.personalDataAccessed, false)
  assert.equal(report.reactivationChecks, 2)
  assert(report.switches.length >= 8)
  assert.equal(report.inactiveHoverChecks.length, 8)
  for (const check of report.inactiveHoverChecks) {
    assert.equal(check.shown, false)
    assert.equal(check.appActive, false)
    assert.equal(check.windowKey, false)
    assert.equal(check.visibleCards, 0)
  }
  if (process.env.RADIUS_SPACES_CAPTURE) {
    const manifest = JSON.parse(await readFile(join(dir, 'capture/manifest.json'), 'utf8'))
    assert.equal(manifest.valid, true, JSON.stringify(manifest.failureReasons))
    assert.equal(manifest.privacyMode, 'desktop-independent-window-exact-sidebar-source-rect')
    assert.equal(manifest.targetWindowID, report.geometry.windowID)
    // SCK displayTime uses the absolute clock; continuous time includes sleep.
    const start = BigInt(report.motionEvent.receivedAbsoluteNs)
    const frames = (await readFile(join(dir, 'capture/frames.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse)
      .filter(frame => frame.status === 'complete' && BigInt(frame.displayTimeNs) >= start)
    assert(new Set(frames.map(frame => frame.contentHash)).size >= 4, 'Require actual delivered intermediate frames')
    for (const frame of frames) {
      assert.equal(frame.geometryRevision, report.geometry.revision)
      assert.deepEqual(frame.validPixelRect, { x: 0, y: 0, width: report.geometry.rect.width * report.geometry.devicePixelRatio,
        height: report.geometry.rect.height * report.geometry.devicePixelRatio })
    }
  }
})
