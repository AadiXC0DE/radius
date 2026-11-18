import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import process from 'node:process'
import console from 'node:console'
import { setTimeout, clearTimeout } from 'node:timers'

test('a cold external link opens once in the last Space and reuses a retained native host', {
  skip: !process.env.RADIUS_ELECTRON_EXEC_PATH || !process.env.CODEX_VIRTUAL_DISPLAY_ID,
  timeout: 45000,
}, async () => {
  const radius = resolve(import.meta.dirname, '../..')
  const root = await mkdtemp(join(tmpdir(), 'radius-external-link-'))
  const require = createRequire(import.meta.url)
  const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild')
  for (const [name, entry] of [['main', 'external-link-startup-electron.ts'], ['preload', 'external-link-preload.ts']]) {
    await esbuild.build({ entryPoints: [join(import.meta.dirname, 'fixtures', entry)],
      outfile: join(root, `${name}.cjs`), bundle: true, platform: 'node', format: 'cjs',
      external: ['electron'], tsconfig: join(radius, 'tsconfig.test.json'),
      define: { 'import.meta.url': JSON.stringify(pathToFileURL(join(root, `${name}.cjs`)).href) },
      ...(name === 'main' ? { banner: { js: "process.on('uncaughtException', error => { console.error(error); process.exit(1); });" } } : {}),
    })
  }
  const env = { ...process.env, RADIUS_EXTERNAL_LINK_ROOT: radius, RADIUS_EXTERNAL_LINK_RUN_DIR: root,
    RADIUS_DISPLAY_RUNNER: process.env.RADIUS_DISPLAY_RUNNER ?? resolve(radius, '../.agents/skills/macos-virtual-display-lab/scripts/virtual-display-run'),
    BROWSER_SHELL_SUPPRESS_WINDOW_ACTIVATION: '1' }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_EARLY_REGISTER_SCHEMES
  const child = spawn(env.RADIUS_ELECTRON_EXEC_PATH, [join(root, 'main.cjs'), '--use-mock-keychain', '--disable-background-networking'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  child.stdout.on('data', chunk => { log += chunk }); child.stderr.on('data', chunk => { log += chunk })
  const timer = setTimeout(() => child.kill('SIGKILL'), 35000)
  let code
  try { code = await new Promise((done, reject) => { child.once('exit', done); child.once('error', reject) }) }
  finally { clearTimeout(timer) }
  await writeFile(join(root, 'runtime.log'), log)
  console.log(`External link evidence: ${root}`)
  const result = JSON.parse(await readFile(join(root, 'result.json'), 'utf8').catch(error => {
    throw new Error(`Missing result: ${log.slice(-4000)}`, { cause: error })
  }))
  assert.equal(code, 0, JSON.stringify(result))
  assert.equal(result.passed, true)
  assert.equal(result.retainedHostReused, true)
  assert.equal(result.lastActiveWindowReused, true)
  assert.equal(result.closedWindowForgotten, true)
  assert.equal(result.overlappingLinksDeliveredOnce, true)
})
