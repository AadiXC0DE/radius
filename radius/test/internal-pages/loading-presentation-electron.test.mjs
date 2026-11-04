import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import process from 'node:process'
import { join, resolve } from 'node:path'
import { clearTimeout, setTimeout } from 'node:timers'
import test from 'node:test'

test('built internal pages show loading feedback before and after React hydration', {
  skip: !process.env.RADIUS_ELECTRON_EXEC_PATH || !process.env.CODEX_VIRTUAL_DISPLAY_ID,
  timeout: 120_000,
}, async () => {
  const directory = process.env.RADIUS_LOADING_PRESENTATION_RUN_DIR
    || await mkdtemp(join(tmpdir(), 'radius-loading-presentation-'))
  await mkdir(directory, { recursive: true })
  const env = { ...process.env, RADIUS_LOADING_PRESENTATION_RUN_DIR: directory }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_EARLY_REGISTER_SCHEMES
  const child = spawn(resolve(env.RADIUS_ELECTRON_EXEC_PATH), [
    join(import.meta.dirname, 'fixtures/loading-presentation-electron.cjs'), '--use-mock-keychain',
  ], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.on('data', chunk => { output += chunk })
  const timer = setTimeout(() => child.kill('SIGTERM'), 110_000)
  let code
  try { code = await new Promise((done, fail) => { child.once('exit', done); child.once('error', fail) }) }
  finally { clearTimeout(timer) }
  await writeFile(join(directory, 'electron.log'), output)
  assert.equal(code, 0, `Evidence: ${directory}\n${output.slice(-4000)}`)
  const report = JSON.parse(await readFile(join(directory, 'result.json'), 'utf8'))
  assert.equal(report.passed, true, JSON.stringify(report))
})
