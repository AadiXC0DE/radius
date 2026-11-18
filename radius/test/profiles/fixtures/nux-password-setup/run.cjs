/* eslint-disable @typescript-eslint/no-require-imports -- Standalone Node fixture runner uses CommonJS. */
/* global require, process, __dirname, __filename, console */
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const root = path.resolve(__dirname, '../../../../..')
const radius = path.join(root, 'radius')
const browserHandoff = process.argv.includes('--browser-handoff')
const localRequire = createRequire(path.join(radius, 'package.json'))
const expectedElectronVersion = localRequire('electron/package.json').version
const electronExecutable = localRequire('electron')
const electronApp = path.dirname(path.dirname(path.dirname(electronExecutable)))
assert.equal(localRequire('electron/package.json').version, expectedElectronVersion, 'Exact installed Electron package required')
for (const dependency of [electronExecutable, localRequire.resolve('typescript')]) {
  assert.ok(fs.realpathSync(dependency).startsWith(fs.realpathSync(root) + path.sep), 'Dependencies must belong to this worktree')
}
// Do not inherit a shared lane, external NODE_PATH, or mutable selector.
process.env.NODE_PATH = path.join(radius, 'node_modules')
process.env.NUX_FIXTURE_ELECTRON_APP = electronApp
process.env.NUX_FIXTURE_EXPECTED_ELECTRON = expectedElectronVersion
process.env.NUX_FIXTURE_ELECTRON_EXECUTABLE = electronExecutable
function command(binary, args, env = process.env) {
  const result = spawnSync(binary, args, { cwd: radius, env, stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${binary} exited ${result.status} (${result.signal ?? 'no signal'})`)
}
if (process.argv[2] === '--leased') {
  const directory = process.env.NUX_FIXTURE_DIR
  if (!directory || !process.env.CODEX_VIRTUAL_DISPLAY_ID) throw new Error('Lease required')
  command(path.join(directory, 'launch'), [path.join(directory, 'NUXFixture.app'), path.join(__dirname, browserHandoff ? 'browser-handoff.cjs' : 'fixture.cjs')], {
    ...process.env,
    BROWSER_SHELL_SUPPRESS_WINDOW_ACTIVATION: '1',
    BROWSER_SHELL_INITIAL_WINDOW_BOUNDS: ['X', 'Y', 'WIDTH', 'HEIGHT'].map(key => Math.round(Number(process.env[`CODEX_VIRTUAL_DISPLAY_BOUNDS_${key}`]))).join(','),
    ELECTRON_EARLY_REGISTER_SCHEMES: JSON.stringify([{ scheme: 'radius', privileges: { standard: true, secure: true } }]),
    ELECTRON_ENABLE_LOGGING: '1',
    ELECTRON_LOG_FILE: path.join(directory, 'electron.log'),
    RADIUS_NUX_PREVIEW_LIBRARY: path.join(radius, 'native/macos-settings/build/Release/libradius-nux-preview.dylib'),
  })
} else {
  // node-gyp rebuild cleans native/macos-settings/build. Keep a live test's
  // binaries/evidence outside that directory while another build is running.
  const build = browserHandoff ? path.join(radius, '.artifacts/nux-browser-handoff') : path.join(radius, 'native/macos-settings/build')
  fs.mkdirSync(build, { recursive: true })
  const directory = fs.mkdtempSync(path.join(build, browserHandoff ? 'nux-browser-handoff-' : 'nux-password-live-'))
  console.log(`Evidence directory: ${directory}`)
  const frameworks = ['AppKit', 'Contacts', 'CoreImage', 'CoreText', 'QuartzCore', 'Metal', 'Security', 'SecurityInterface', 'UniformTypeIdentifiers'].flatMap(name => ['-framework', name])
  const flags = ['-bundle', '-fobjc-arc', '-std=c++20', '-mmacosx-version-min=13.0', '-I/opt/homebrew/include/node', '-Wl,-undefined,dynamic_lookup']
  let failure
  try {
    if (browserHandoff) {
      const esbuild = createRequire(localRequire.resolve('vite/package.json'))('esbuild')
      esbuild.buildSync({ stdin: { contents: `
        export { createPresentationWindow } from './src/main/windows/create-presentation-window';
        export { configureProfileSpacePresentation, createProfileSpaceSurface, attachProfileSpacePresentation,
          presentProfileSpace, closeProfileSpaceMember, forgetProfileSpacePresentation,
          profileSpaceHost, activeProfileSpaceWindow, focusActiveProfileSpace, installProfileSurfaceCloseHandler
        } from './src/main/features/profiles/window-manager/profile-space-presentation';
      `, resolveDir: radius, loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs',
        external: ['electron'], tsconfig: path.join(radius, 'tsconfig.test.json'),
        outfile: path.join(directory, 'presentation.cjs') })
    }
    const contents = path.join(directory, 'NUXFixture.app/Contents')
    fs.mkdirSync(path.join(contents, 'MacOS'), { recursive: true })
    fs.writeFileSync(path.join(contents, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.radius.fixture.nux-password</string><key>CFBundleExecutable</key><string>NUXFixture</string><key>CFBundleName</key><string>NUX Password Fixture</string><key>CFBundlePackageType</key><string>APPL</string><key>LSUIElement</key><true/></dict></plist>`)
    command('clang', [path.join(__dirname, 'entry.c'), '-o', path.join(contents, 'MacOS/NUXFixture')])
    command('clang++', [...flags, 'native/macos-settings/src/macos_settings_bridge.mm', '-o', path.join(directory, 'macos-settings.node'), ...frameworks])
    command('clang++', [...flags, path.join(__dirname, 'probe.mm'), '-o', path.join(directory, 'probe.node'), '-framework', 'AppKit'])
    if (browserHandoff) command('clang++', [...flags, path.join(__dirname, 'browser-host-probe.mm'), '-o', path.join(directory, 'host-probe.node'), '-framework', 'AppKit'])
    command('swiftc', [path.join(__dirname, 'launch.swift'), '-o', path.join(directory, 'launch'), '-framework', 'AppKit'])
    command(path.join(root, '.agents/skills/macos-virtual-display-lab/scripts/virtual-display-run'), [
      '--name', 'NUX Password Fixture', '--refresh', '100', '--min-refresh', '100',
      '--metadata', path.join(directory, 'display.json'), '--', process.execPath, __filename, '--leased', ...(browserHandoff ? ['--browser-handoff'] : []),
    ], { ...process.env, NUX_FIXTURE_DIR: directory })
  } catch (error) {
    failure = error
  } finally {
    // Only fixture-created data is removed. Evidence remains under ignored build/.
    for (const name of ['user-data', 'session-data', 'macos-settings.node', 'probe.node', 'host-probe.node', 'launch', 'NUXFixture.app']) fs.rmSync(path.join(directory, name), { recursive: true, force: true })
  }
  const reportFile = path.join(directory, 'result.json')
  if (!fs.existsSync(reportFile)) throw failure ?? new Error('Fixture report missing')
  const report = JSON.parse(fs.readFileSync(reportFile, 'utf8'))
  assert.equal(report.electron, expectedElectronVersion, 'Live Electron runtime must match the installed package')
  assert.equal(fs.realpathSync(report.electronExecutable), fs.realpathSync(electronExecutable), 'Live process must use the resolved installed executable')
  console.log(`${report.passed ? 'PASS' : 'FAIL'}: ${report.checks?.length ?? 0} passed, ${report.failures?.length ?? 0} failed live assertions; evidence ${directory}`)
  if (report.error) console.error(report.error)
  for (const name of report.failures ?? []) console.error(`FAIL: ${name}`)
  if (failure || !report.passed) process.exitCode = 1
}
