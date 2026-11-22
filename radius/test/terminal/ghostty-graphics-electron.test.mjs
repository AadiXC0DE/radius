import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { log } from 'node:console'
import { setTimeout, clearTimeout } from 'node:timers'
import test from 'node:test'

const require = createRequire(import.meta.url)
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild')

test('Kitty images render, scroll, layer and disappear correctly in the production Electron terminal', {
  skip: !process.env.RADIUS_ELECTRON_EXEC_PATH || !process.env.CODEX_VIRTUAL_DISPLAY_ID, timeout: 30_000,
}, async () => {
  const radius = resolve(import.meta.dirname, '../..')
  const runDir = await mkdtemp(join(tmpdir(), 'radius-kitty-graphics-'))
  const wasm = await readFile(join(radius, '../packages/ghostty-terminal/assets/ghostty-vt.wasm'))
  await build({ absWorkingDir: radius, bundle: true, platform: 'browser', format: 'iife',
    entryPoints: ['test/terminal/fixtures/ghostty-graphics-page.ts'], outfile: join(runDir, 'page.js'),
    define: { __GHOSTTY_WASM__: JSON.stringify(wasm.toString('base64')) } })
  await writeFile(join(runDir, 'page.html'), '<!doctype html><style>body{margin:24px;background:#101720}#terminal{padding:16px}</style><div id="terminal"></div><script src="page.js"></script>')
  const env = { ...process.env, RADIUS_GRAPHICS_RUN_DIR: runDir,
    ELECTRON_EARLY_REGISTER_SCHEMES: JSON.stringify([{ scheme: 'radius', privileges: { standard: true, secure: true, supportFetchAPI: true } }]) }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(env.RADIUS_ELECTRON_EXEC_PATH, [join(import.meta.dirname, 'fixtures/ghostty-graphics-electron.cjs'), '--use-mock-keychain'], {
    env, stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  child.stdout.on('data', chunk => { output += chunk }); child.stderr.on('data', chunk => { output += chunk })
  const timer = setTimeout(() => child.kill('SIGKILL'), 25_000)
  let code
  try { code = await new Promise((done, reject) => { child.once('exit', done); child.once('error', reject) }) }
  finally { clearTimeout(timer) }
  await writeFile(join(runDir, 'electron.log'), output)
  const failure = await readFile(join(runDir, 'failure.txt'), 'utf8').catch(() => '')
  assert.equal(code, 0, `${runDir}\n${failure}\n${output.slice(-2000)}`)
  const result = JSON.parse(await readFile(join(runDir, 'result.json'), 'utf8'))
  assert.equal(result.passed, true); assert.equal(result.cases.length, 9)
  log(`Kitty graphics pixel evidence: ${runDir}`)
})
