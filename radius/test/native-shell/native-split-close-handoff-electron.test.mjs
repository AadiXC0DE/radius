import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { setTimeout, clearTimeout } from 'node:timers'
import test from 'node:test'
import ts from 'typescript'

test('real split closes retain surviving Chromium views across asynchronous AppKit geometry', {
  skip: process.platform !== 'darwin' || !process.env.RADIUS_ELECTRON_EXEC_PATH,
  timeout: 60_000,
}, async () => {
  const radius = resolve(import.meta.dirname, '../..')
  const runDir = process.env.RADIUS_SPLIT_CLOSE_RUN_DIR
    ? resolve(process.env.RADIUS_SPLIT_CLOSE_RUN_DIR)
    : await mkdtemp(join(tmpdir(), 'radius-split-close-handoff-'))
  await mkdir(runDir, { recursive: true })
  const compiled = ts.transpileModule(await readFile(join(radius,
    'src/shared/native-shell/viewport-geometry-controller.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  await writeFile(join(runDir, 'geometry-controller.cjs'), compiled.outputText)
  const env = { ...process.env, RADIUS_SPLIT_CLOSE_RUN_DIR: runDir }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(resolve(env.RADIUS_ELECTRON_EXEC_PATH), [
    join(import.meta.dirname, 'fixtures/native-split-close-handoff-electron.cjs'),
  ], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.on('data', chunk => { output += chunk })
  const timeout = setTimeout(() => child.kill('SIGTERM'), 50_000)
  let code
  try {
    code = await new Promise((resolveExit, reject) => {
      child.once('error', reject)
      child.once('exit', resolveExit)
    })
  } finally { clearTimeout(timeout) }
  await writeFile(join(runDir, 'electron.log'), output)
  assert.equal(code, 0, `Evidence: ${runDir}\n${output.slice(-2000)}`)
  const result = JSON.parse(await readFile(join(runDir, 'result.json'), 'utf8'))
  assert.equal(result.passed, true, JSON.stringify(result))
  assert.equal(result.hiddenWindowsOnly, true)
  assert.equal(result.cases.length, 2)
  assert.equal(result.cases.reduce((sum, entry) => sum + entry.closes.length, 0), 14)
  assert.equal(result.cases.reduce((sum, entry) => sum + entry.closes.reduce(
    (count, close) => count + close.pending.length + close.presented.length, 0), 0), 112)
})
