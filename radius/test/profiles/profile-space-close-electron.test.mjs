import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import process from 'node:process'
import console from 'node:console'
import { setTimeout, clearTimeout } from 'node:timers'

test('a retained Space window cannot be exposed, and Delete Space still closes it', {
  skip: process.platform !== 'darwin' || !process.env.RADIUS_ELECTRON_EXEC_PATH || !process.env.CODEX_VIRTUAL_DISPLAY_ID,
  timeout: 60_000,
}, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'space-close-'))
  const radius = resolve(import.meta.dirname, '../..')
  const require = createRequire(import.meta.url)
  const { build } = createRequire(require.resolve('electron-vite'))('esbuild')
  await build({ entryPoints: [join(radius, 'src/main/features/profiles/window-manager/profile-space-presentation.ts')],
    bundle: true, platform: 'node', format: 'cjs', external: ['electron'], outfile: join(dir, 'presentation.cjs') })
  const headers = process.env.RADIUS_NODE_HEADERS ?? join(homedir(), 'Library/Caches/node-gyp/44.2.0/include/node')
  execFileSync('/usr/bin/clang++', ['-std=c++17', '-shared', '-fPIC', '-undefined', 'dynamic_lookup', '-fobjc-arc',
    '-framework', 'AppKit', '-I', headers, join(import.meta.dirname, 'fixtures/space-activation-guard.mm'),
    '-o', join(dir, 'activation-guard.node')])
  const env = { ...process.env, RADIUS_SPACES_TEST_DIR: dir, RADIUS_SPACES_STABLE_HOST: '1' }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(resolve(env.RADIUS_ELECTRON_EXEC_PATH), [join(import.meta.dirname, 'fixtures/profile-space-close-electron.mjs'),
    '--use-mock-keychain', '--disable-background-networking'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', chunk => { output += chunk }); child.stderr.on('data', chunk => { output += chunk })
  const timer = setTimeout(() => child.kill('SIGKILL'), 45_000)
  let code
  try { code = await new Promise((accept, reject) => { child.once('error', reject); child.once('exit', accept) }) }
  finally { clearTimeout(timer) }
  await writeFile(join(dir, 'runtime.log'), output)
  console.log(`Close protection evidence: ${dir}`)
  const report = JSON.parse(await readFile(join(dir, 'result.json'), 'utf8'))
  assert.equal(code, 0, JSON.stringify(report.errors))
  assert.equal(report.passed, true)
  assert.equal(report.protectedCloses, 2)
  assert.equal(report.explicitDeletion, true)
})
