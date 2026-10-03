import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { setTimeout, clearTimeout } from 'node:timers'
import test from 'node:test'

test('split CSS preserves glass, equal nested gaps, aligned edges and fullscreen', {
  skip: !process.env.RADIUS_ELECTRON_EXEC_PATH,
  timeout: 40_000,
}, async () => {
  const runDir = await mkdtemp(join(tmpdir(), 'radius-split-glass-'))
  const env = { ...process.env, RADIUS_SPLIT_GLASS_RUN_DIR: runDir }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(resolve(env.RADIUS_ELECTRON_EXEC_PATH), [
    join(import.meta.dirname, 'fixtures/split-glass-electron.cjs'),
  ], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', (chunk) => { output += chunk })
  child.stderr.on('data', (chunk) => { output += chunk })
  const timeout = setTimeout(() => child.kill('SIGTERM'), 30_000)
  let code
  try {
    code = await new Promise((resolveExit, reject) => {
      child.once('error', reject)
      child.once('exit', resolveExit)
    })
  } finally { clearTimeout(timeout) }
  await writeFile(join(runDir, 'electron.log'), output)
  assert.equal(code, 0, output)
  const result = JSON.parse(await readFile(join(runDir, 'result.json'), 'utf8'))
  assert.equal(result.hiddenWindowOnly, true)
  assert.equal(result.cases.length, 16)
  assert.equal(result.spacingCases.length, 16)
})
