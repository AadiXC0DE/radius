import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

test('global native restart preserves every Space on cancellation and commits only after all votes', {
  skip: !process.env.RADIUS_ELECTRON_EXEC_PATH || !process.env.CODEX_VIRTUAL_DISPLAY_ID,
  timeout: process.env.RADIUS_RESTART_INTERACTIVE ? 240000 : 75000,
}, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radius-global-restart-'))
  const require = createRequire(import.meta.url)
  const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild')
  const root = resolve(import.meta.dirname, '../..')
  await esbuild.build({ entryPoints: [join(import.meta.dirname, 'fixtures/global-restart-electron.ts')],
    outfile: join(dir, 'main.cjs'), bundle: true, platform: 'node', format: 'cjs', external: ['electron'],
    tsconfig: join(root, 'tsconfig.node.json'),
  })
  const env = { ...process.env, RADIUS_RESTART_TEST_DIR: dir, RADIUS_APP_ROOT: root }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(env.RADIUS_ELECTRON_EXEC_PATH, [join(dir, 'main.cjs'), '--use-mock-keychain', '--disable-background-networking'], { env })
  let output = ''
  const append = chunk => { output = (output + chunk).slice(-64000); if (env.RADIUS_RESTART_INTERACTIVE || env.RADIUS_RESTART_VERBOSE) console.log(String(chunk)) }
  child.stdout.on('data', append); child.stderr.on('data', append)
  // This isolated test process can intentionally veto quit; bound its lifetime.
  const timeout = setTimeout(() => child.kill('SIGKILL'), env.RADIUS_RESTART_INTERACTIVE ? 230000 : 65000)
  let code
  try { code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve) }) }
  finally { clearTimeout(timeout) }
  await writeFile(join(dir, 'runtime.log'), output)
  console.log(`Global restart evidence: ${dir}`)
  const report = JSON.parse(await readFile(join(dir, 'result.json'), 'utf8').catch(() => {
    throw new Error(`Missing result: ${output.slice(-5000)}`)
  }))
  assert.equal(code, 0, JSON.stringify(report))
  assert.equal(report.passed, true, JSON.stringify(report))
  if (!env.RADIUS_RESTART_INTERACTIVE) {
    assert.equal(report.cancelledIntact, true)
    assert.equal(report.lateReplySafe, true)
    assert.equal(report.requestIdentitySafe, true)
    assert.equal(report.changedDocumentSafe, true)
    assert.equal(report.committedIntact, true)
    assert.equal(report.separateHost, true)
    assert.equal(report.productionCloseOrder, true)
    assert.equal(report.modalCleanedUp, true)
    assert.equal(report.installerCalls, 1)
    assert(report.nativePrompts >= 4)
  }
})
