import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

test('site controls native popup above a real webpage, routing and stale-session fencing', {
  skip: !process.env.RADIUS_ELECTRON_EXEC_PATH || !process.env.CODEX_VIRTUAL_DISPLAY_ID,
  timeout: 60_000,
}, async () => {
  const root = resolve(import.meta.dirname, '../..')
  const dir = await mkdtemp(join(tmpdir(), 'radius-page-site-controls-'))
  const require = createRequire(import.meta.url)
  const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild')
  for (const [entry, name] of [
    ['src/shared/native-shell/sanitize.ts', 'sanitize'],
    ['src/shared/native-shell/viewport-geometry-controller.ts', 'geometry'],
    ['src/shared/site-menu/content-setting-pattern.ts', 'pattern'],
    ['src/renderer/features/navigation/services/renderer-site-toolbar-service.ts', 'service'],
  ]) await esbuild.build({ entryPoints: [join(root, entry)], bundle: true, platform: 'node', format: 'cjs',
    outfile: join(dir, `${name}.cjs`), tsconfig: join(root, 'tsconfig.test.json') })
  assert(process.env.RADIUS_NODE_HEADERS)
  execFileSync('/usr/bin/clang++', ['-std=c++17', '-shared', '-fPIC', '-undefined', 'dynamic_lookup', '-fobjc-arc',
    '-framework', 'AppKit', '-framework', 'QuartzCore', '-I', process.env.RADIUS_NODE_HEADERS,
    join(import.meta.dirname, 'fixtures/page-site-controls-probe.mm'), '-o', join(dir, 'controls.node')])
  const env = { ...process.env, RADIUS_PAGE_SITE_CONTROLS_DIR: dir, RADIUS_PAGE_SITE_CONTROLS_ROOT: root,
    ELECTRON_EARLY_REGISTER_SCHEMES: JSON.stringify([{ scheme: 'radius', privileges: { standard: true, secure: true } }]) }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(env.RADIUS_ELECTRON_EXEC_PATH, [join(import.meta.dirname, 'fixtures/page-site-controls-electron.cjs'),
    '--use-mock-keychain', '--disable-background-networking'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', data => { output += data }); child.stderr.on('data', data => { output += data })
  const timer = setTimeout(() => child.kill('SIGTERM'), 45_000)
  let code
  try { code = await new Promise((done, fail) => { child.once('exit', done); child.once('error', fail) }) }
  finally { clearTimeout(timer) }
  await writeFile(join(dir, 'runtime.log'), output)
  console.log(`Site controls evidence: ${dir}`)
  const report = JSON.parse(await readFile(join(dir, 'result.json'), 'utf8').catch(() => {
    throw new Error(`No native test report: ${output.slice(-4000)}`)
  }))
  assert.equal(code, 0, JSON.stringify(report))
  assert.equal(report.passed, true)
})
