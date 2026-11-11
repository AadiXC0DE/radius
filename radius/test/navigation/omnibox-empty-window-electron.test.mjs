import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

test('empty-window autocomplete uses the browsing profile without creating a tab until selection', {
  skip: !process.env.RADIUS_ELECTRON_EXEC_PATH, timeout: 60_000,
}, async () => {
  const runDir = await mkdtemp(join(tmpdir(), 'radius-empty-autocomplete-'))
  const require = createRequire(import.meta.url)
  const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild')
  await esbuild.build({ entryPoints: [join(import.meta.dirname, 'fixtures/omnibox-empty-window-page.mjs')],
    bundle: true, platform: 'node', format: 'cjs', outfile: join(runDir, 'payload.cjs'),
    tsconfig: resolve(import.meta.dirname, '../../tsconfig.test.json') })
  const env = { ...process.env, RADIUS_EMPTY_AUTOCOMPLETE_RUN: runDir }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(resolve(env.RADIUS_ELECTRON_EXEC_PATH), [
    join(import.meta.dirname, 'fixtures/omnibox-empty-window-electron.cjs'),
    '--use-mock-keychain', '--disable-background-networking',
  ], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.on('data', chunk => { output += chunk })
  const timer = setTimeout(() => child.kill('SIGTERM'), 45_000)
  let code
  try { code = await new Promise((resolveExit, reject) => { child.once('error', reject); child.once('exit', resolveExit) }) }
  finally { clearTimeout(timer) }
  await writeFile(join(runDir, 'runtime.log'), output)
  const report = JSON.parse(await readFile(join(runDir, 'result.json'), 'utf8').catch(error => {
    throw new Error(`No report: ${runDir}, code=${code}\n${output.slice(-4000)}`, { cause: error })
  }))
  console.log(`Empty-window autocomplete evidence: ${runDir}`)
  assert.equal(code, 0, JSON.stringify(report))
  assert.equal(report.passed, true)
})
