import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import process from 'node:process'
import console from 'node:console'
import { setTimeout, clearTimeout } from 'node:timers'

test('Getting Started survives partitioned native group receipts and NUX retries', {
  skip: !process.env.RADIUS_ELECTRON_EXEC_PATH, timeout: 30000,
}, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nux-starter-native-'))
  const require = createRequire(import.meta.url)
  const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild')
  await esbuild.build({ entryPoints: [resolve('src/main/features/nux/getting-started-tab-group.ts')],
    bundle: true, platform: 'node', format: 'cjs', outfile: join(dir, 'seed.cjs'), tsconfig: 'tsconfig.test.json' })
  const env = { ...process.env, RADIUS_STARTER_TEST_DIR: dir }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(env.RADIUS_ELECTRON_EXEC_PATH,
    [join(import.meta.dirname, 'fixtures/getting-started-tab-group.cjs'), '--use-mock-keychain', '--disable-background-networking'],
    { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', data => { output += data })
  child.stderr.on('data', data => { output += data })
  const timer = setTimeout(() => child.kill('SIGTERM'), 25000)
  let code
  try { code = await new Promise((done, reject) => { child.once('exit', done); child.once('error', reject) }) }
  finally { clearTimeout(timer) }
  assert.equal(code, 0, output)
  const result = JSON.parse(await readFile(join(dir, 'result.json'), 'utf8'))
  assert.equal(result.cases.length, 2)
  for (const entry of result.cases) {
    assert.equal(entry.tabCount, 5)
    assert.equal(entry.groupCount, 1)
    assert.equal(entry.groupTitle, 'Getting Started')
    assert.equal(entry.selectedStarter, true)
  }
  console.log('Native starter-tab evidence:', dir)
})
