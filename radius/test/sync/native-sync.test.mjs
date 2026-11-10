import assert from 'node:assert/strict'
import console from 'node:console'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { URL } from 'node:url'
import process from 'node:process'
import { setTimeout, clearTimeout } from 'node:timers'
const { build } = createRequire(new URL('../../../website/package.json', import.meta.url))('esbuild')

test('two native profiles sync bookmarks through the encrypted HTTP relay', {
  skip: !process.env.RADIUS_ELECTRON_EXEC_PATH,
  timeout: 60_000,
}, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'radius-sync-e2e-'))
  try {
    const script = join(directory, 'sync.cjs')
    await build({ entryPoints: [join(import.meta.dirname, 'native-sync.electron.ts')], bundle: true, platform: 'node', format: 'cjs', external: ['electron'], outfile: script, logLevel: 'silent' })
    const env = { ...process.env, RADIUS_SYNC_TEST_DATA: join(directory, 'data'), ELECTRON_EARLY_REGISTER_SCHEMES: JSON.stringify([{ scheme: 'radius', privileges: { standard: true, secure: true } }]) }
    delete env.ELECTRON_RUN_AS_NODE
    const child = spawn(process.env.RADIUS_ELECTRON_EXEC_PATH, [script, '--use-mock-keychain'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout.on('data', chunk => { output += chunk })
    child.stderr.on('data', chunk => { output += chunk })
    const timeout = setTimeout(() => child.kill('SIGTERM'), 45_000)
    try {
      const code = await new Promise((resolve, reject) => { child.once('exit', resolve); child.once('error', reject) })
      assert.equal(code, 0, output.slice(-6000))
      assert.match(output, /SYNC_NATIVE_E2E_PASSED/)
      console.log(output.split('\n').find(line => line.startsWith('SYNC_NATIVE_RUNTIME ')))
    } finally { clearTimeout(timeout) }
  } finally { await rm(directory, { recursive: true, force: true }) }
})
