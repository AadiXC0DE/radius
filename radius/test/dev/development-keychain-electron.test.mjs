import process from 'node:process'
import console from 'node:console'
import { setTimeout, clearTimeout } from 'node:timers'
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'

test('direct dev encryption and cookie writes make zero real Keychain calls', {
  skip: process.platform !== 'darwin' || !process.env.RADIUS_ELECTRON_EXEC_PATH, timeout: 45_000,
}, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'radius-keychain-regression-'))
  const require = createRequire(import.meta.url)
  const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild')
  await esbuild.build({ entryPoints: [resolve(import.meta.dirname, '../../src/main/lib/development-keychain.ts')],
    bundle: true, platform: 'node', format: 'cjs', outfile: join(dir, 'development-keychain.cjs') })
  const auditLibrary = join(dir, 'keychain-access-audit.dylib')
  execFileSync('xcrun', ['clang', '-dynamiclib', '-framework', 'Security', '-framework', 'CoreFoundation',
    join(import.meta.dirname, 'fixtures/keychain-access-audit.c'), '-o', auditLibrary])
  const evidence = {}
  for (const mode of ['control', 'protected']) {
    const auditPath = join(dir, mode + '.jsonl')
    const env = { ...process.env, RADIUS_KEYCHAIN_TEST_DIR: dir, RADIUS_KEYCHAIN_AUDIT_PATH: auditPath,
      DYLD_INSERT_LIBRARIES: auditLibrary }
    delete env.ELECTRON_RUN_AS_NODE
    delete env.ELECTRON_EARLY_REGISTER_SCHEMES
    // Deliberately omit the mock switch. The production startup helper must
    // enable it; the control is denied by the audit library before reaching macOS.
    const child = spawn(resolve(env.RADIUS_ELECTRON_EXEC_PATH), [
      join(import.meta.dirname, 'fixtures/development-keychain-electron.cjs'), mode,
    ], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    const append = chunk => { output = (output + chunk).slice(-32_000) }
    child.stdout.on('data', append)
    child.stderr.on('data', append)
    const timer = setTimeout(() => child.kill('SIGTERM'), 15_000)
    let code
    try { code = await new Promise((done, reject) => { child.once('exit', done); child.once('error', reject) }) }
    finally { clearTimeout(timer) }
    await writeFile(join(dir, mode + '.log'), output)
    assert.equal(code, 0, output)
    const report = JSON.parse(await readFile(join(dir, mode + '.json'), 'utf8'))
    const audit = (await readFile(auditPath, 'utf8')).trim().split('\n').map(line => JSON.parse(line))
    assert.ok(audit.some(entry => entry.pid === report.pid && entry.event === 'loaded'), 'Keychain interception must be active')
    evidence[mode] = { ...report, keychainCalls: audit.filter(entry => entry.event !== 'loaded') }
  }
  assert.equal(evidence.control.initialMock, false)
  assert.equal(evidence.control.available, false)
  assert.ok(evidence.control.keychainCalls.some(call => call.event === 'SecItemCopyMatching' && call.reproductionService))
  assert.equal(evidence.protected.initialMock, false)
  assert.equal(evidence.protected.mock, true)
  assert.equal(evidence.protected.roundtrip, true)
  assert.equal(evidence.protected.cookieCount, 1)
  assert.deepEqual(evidence.protected.keychainCalls, [])
  await writeFile(join(dir, 'result.json'), JSON.stringify(evidence, null, 2))
  console.log(`Keychain regression evidence: ${dir}`)
})
