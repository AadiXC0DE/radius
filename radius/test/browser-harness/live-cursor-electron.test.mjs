import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtemp, readFile, writeFile, symlink } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import process from 'node:process'
import console from 'node:console'
import { setTimeout, clearTimeout } from 'node:timers'

const auditDragLabel = process.env.RADIUS_CURSOR_DRAG_LABEL_AUDIT === '1'
test(process.env.RADIUS_CHAT_THEME_ONLY === '1' ? 'Space themes match real chat CSS and native overlays in light, dark and private appearance' : auditDragLabel ? 'Native drag input tracks correctly and the action label stays stable near the viewport edge'
  : 'Cua cursor and action tag visibly follow the window theme over native browser tabs', {
  skip: process.platform !== 'darwin' || !process.env.RADIUS_ELECTRON_EXEC_PATH || !process.env.CODEX_VIRTUAL_DISPLAY_ID,
  timeout: 60_000,
}, async () => {
  const radius = resolve(import.meta.dirname, '../..')
  const output = await mkdtemp(join(tmpdir(), 'radius-live-cursor-'))
  const config = await readFile(join(radius, 'native/macos-browser-harness-cursor/build/config.gypi'), 'utf8')
  const headersRoot = config.match(/"nodedir":\s*"([^"]+)"/)?.[1]
  // This probe uses only stable Node-API. Build caches may remove the private
  // Electron headers after rebuilding; the host Node headers work as well.
  const headers = [process.env.RADIUS_ELECTRON_NODE_HEADERS, headersRoot && join(headersRoot, 'include/node'),
    resolve(dirname(process.execPath), '../include/node')].find(path => path && existsSync(join(path, 'node_api.h')))
  assert(headers, 'Supply RADIUS_ELECTRON_NODE_HEADERS pointing to include/node')
  execFileSync('/usr/bin/clang++', ['-std=c++20', '-shared', '-fPIC', '-undefined', 'dynamic_lookup', '-fobjc-arc',
    '-framework', 'AppKit', '-I', headers, join(import.meta.dirname, 'fixtures/live-cursor-probe.mm'), '-o', join(output, 'probe.node')])
  const require = createRequire(import.meta.url)
  const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild')
  // Sentry stays external, at its absolute path (the bundle lives in a temp
  // directory): its profiler ships .node binaries esbuild cannot bundle.
  const radiusRequire = createRequire(join(radius, 'package.json'))
  const sentryExternal = { name: 'sentry-external', setup(builder) {
    builder.onResolve({ filter: /^@sentry\// }, args => ({ path: radiusRequire.resolve(args.path), external: true }))
  } }
  await esbuild.build({ absWorkingDir: radius, bundle: true, platform: 'node', format: 'cjs', external: ['electron'],
    plugins: [sentryExternal],
    tsconfig: 'tsconfig.node.json', outfile: join(output, 'runtime.cjs'),
    entryPoints: [join(import.meta.dirname, 'fixtures/live-cursor-runtime.ts')] })
  const env = { ...process.env, RADIUS_CURSOR_OUTPUT: output, BROWSER_SHELL_SUPPRESS_WINDOW_ACTIVATION: '1',
    ELECTRON_EARLY_REGISTER_SCHEMES: JSON.stringify([{ scheme: 'radius', privileges: { standard: true, secure: true } }]) }
  delete env.ELECTRON_RUN_AS_NODE
  await symlink(join(radius, 'native'), join(output, 'native'))
  await writeFile(join(output, 'package.json'), JSON.stringify({ main: join(import.meta.dirname, 'fixtures/live-cursor-electron.cjs') }))
  const child = spawn(resolve(env.RADIUS_ELECTRON_EXEC_PATH), [output,
    '--use-mock-keychain', '--disable-background-networking'], { cwd: radius, env, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  child.stdout.on('data', data => { log += data }); child.stderr.on('data', data => { log += data })
  const timer = setTimeout(() => child.kill('SIGTERM'), 45_000)
  let code
  try { code = await new Promise((done, fail) => { child.once('exit', done); child.once('error', fail) }) }
  finally { clearTimeout(timer) }
  await writeFile(join(output, 'runtime.log'), log)
  // A fixture that throws while loading never writes result.json; show why.
  const report = JSON.parse(await readFile(join(output, 'result.json'), 'utf8').catch(error => {
    throw new Error(`Fixture wrote no result (exit ${code}): ${error.message}\n${log.slice(-6000)}`)
  }))
  console.log(`Live cursor evidence: ${output}`)
  assert.equal(code, 0, report.error || `See ${output}/result.json`)
  assert.equal(report.passed, true)
  if (auditDragLabel) assert.deepEqual(report.auditFindings, {
    dragPassed: true,
    edgeJitterReproduced: false,
    singleCurveFlipReproduced: false,
    labelLengthFlipReproduced: false,
  }, 'The native label must not repeatedly switch sides during small movements, one Cua path, or task-label updates')
})
