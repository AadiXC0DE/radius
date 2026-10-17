import process from 'node:process'
import console from 'node:console'
import { setTimeout, clearTimeout } from 'node:timers'
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'

test('Chrome cookie import crosses the global GC threshold without crashing or stalling', {
  skip: !process.env.RADIUS_ELECTRON_EXEC_PATH, timeout: 60_000,
}, async () => {
  const radius = resolve(import.meta.dirname, '../..')
  const dir = await mkdtemp(join(tmpdir(), 'radius-cookie-import-'))
  const profile = join(dir, 'Chrome', 'Default')
  await mkdir(join(profile, 'Network'), { recursive: true })
  const now = Date.now()
  const chromeTime = ms => (BigInt(ms) + 11_644_473_600_000n) * 1000n
  const sql = [
    'CREATE TABLE cookies(host_key TEXT, name TEXT, value TEXT, path TEXT, is_secure INTEGER, is_httponly INTEGER, has_expires INTEGER, is_persistent INTEGER, samesite INTEGER, creation_utc INTEGER, last_access_utc INTEGER, expires_utc INTEGER);',
    'BEGIN;',
  ]
  for (let i = 0; i < 4000; i++) {
    // Mix valid source times with absent times. Distinct registrable domains
    // avoid the much smaller per-site limit, which would hide this regression.
    const created = i % 2 ? chromeTime(now - 86_400_000) : 0n
    const accessed = i % 2 ? chromeTime(now - 60_000) : 0n
    sql.push(`INSERT INTO cookies VALUES ('cookie-${i}.test','fixture','synthetic','/',1,1,1,1,1,${created},${accessed},${chromeTime(now + 86_400_000)});`)
  }
  sql.push('COMMIT;')
  execFileSync('/usr/bin/sqlite3', [join(profile, 'Network', 'Cookies')], { input: sql.join('\n') })
  const require = createRequire(import.meta.url)
  const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild')
  await esbuild.build({
    entryPoints: [join(radius, 'src/main/features/profiles/import/browser-secret-import.ts')],
    bundle: true, platform: 'node', format: 'cjs', outfile: join(dir, 'importer.cjs'),
    external: ['electron'], tsconfig: join(radius, 'tsconfig.test.json'),
    plugins: [{ name: 'synthetic-keychain', setup(build) {
      build.onLoad({ filter: /chromium-safe-storage\.ts$/ }, () => ({
        contents: "export async function getChromiumSafeStoragePassword() { return 'synthetic-test-key'; }", loader: 'ts',
      }))
    } }],
  })
  const env = { ...process.env, RADIUS_COOKIE_IMPORT_EVIDENCE: dir }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_EARLY_REGISTER_SCHEMES
  const child = spawn(resolve(env.RADIUS_ELECTRON_EXEC_PATH), [
    join(import.meta.dirname, 'fixtures/browser-cookie-import-electron.cjs'), '--use-mock-keychain', '--disable-background-networking',
  ], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  const append = chunk => { output = (output + chunk).slice(-64_000) }
  child.stdout.on('data', append)
  child.stderr.on('data', append)
  const timer = setTimeout(() => child.kill('SIGTERM'), 45_000)
  let code
  try { code = await new Promise((done, reject) => { child.once('error', reject); child.once('exit', done) }) }
  finally { clearTimeout(timer) }
  await writeFile(join(dir, 'runtime.log'), output)
  console.log(`Cookie import runtime evidence: ${dir}`)
  assert.equal(code, 0, output.slice(-4000))
  const report = JSON.parse(await readFile(join(dir, 'result.json'), 'utf8'))
  assert.equal(report.importedCount, 4000)
  assert.equal(report.storedCount, 4000)
  assert.equal(report.skippedCount, 0)
  assert.deepEqual(report.warnings, [])
  assert.deepEqual(report.crashes, [])
  assert.equal(report.listenersAfter, report.listenersBefore)
})
