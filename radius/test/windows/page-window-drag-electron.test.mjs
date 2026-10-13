import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { setTimeout, clearTimeout } from 'node:timers'
import test from 'node:test'

const require = createRequire(import.meta.url)
const { build } = require(require.resolve('esbuild', { paths: [require.resolve('vite')] }))

test('single-page top dragging preserves real Chromium controls and page-owned gestures', {
  skip: process.platform !== 'darwin' || !process.env.RADIUS_ELECTRON_EXEC_PATH || !process.env.CODEX_VIRTUAL_DISPLAY_ID,
  timeout: 60_000,
}, async () => {
  const radius = resolve(import.meta.dirname, '../..')
  const runDir = process.env.RADIUS_PAGE_DRAG_RUN_DIR
    ? resolve(process.env.RADIUS_PAGE_DRAG_RUN_DIR) : await mkdtemp(join(tmpdir(), 'radius-page-drag-'))
  await mkdir(runDir, { recursive: true })
  await build({ entryPoints: [join(radius, 'src/preload/contentview-keybindings.ts')],
    bundle: true, platform: 'browser', format: 'iife', outfile: join(runDir, 'preload.js') })
  await build({ entryPoints: [join(radius, 'src/preload/page-window-drag.ts')],
    bundle: true, platform: 'browser', format: 'iife', globalName: 'PageDrag', outfile: join(runDir, 'page-drag.js') })
  const env = { ...process.env, RADIUS_PAGE_DRAG_RUN_DIR: runDir }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(resolve(env.RADIUS_ELECTRON_EXEC_PATH), [join(import.meta.dirname, 'fixtures/page-window-drag.cjs')], {
    env, stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.on('data', chunk => { output += chunk })
  const timer = setTimeout(() => child.kill('SIGTERM'), 50_000)
  let code
  try {
    code = await new Promise((resolveExit, reject) => {
      child.once('error', reject); child.once('exit', resolveExit)
    })
  } finally { clearTimeout(timer) }
  await writeFile(join(runDir, 'electron.log'), output)
  assert.equal(code, 0, `Evidence: ${runDir}\n${output.slice(-3000)}`)
  const result = JSON.parse(await readFile(join(runDir, 'result.json'), 'utf8'))
  assert.equal(result.passed, true, JSON.stringify(result))
  assert.equal(result.isolatedDisplay, true)
  assert.equal(result.windowFocused, false)
  assert.ok(result.cases.length >= 20)
})
