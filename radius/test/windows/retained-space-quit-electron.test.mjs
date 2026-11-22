import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import process from 'node:process'
import console from 'node:console'
import { setTimeout, clearTimeout } from 'node:timers'

// Run under macos-virtual-display-lab with an exact RADIUS_ELECTRON_EXEC_PATH.
// RADIUS_CLOSE_PROBE_LATE=1 selects bounded six-second shell/guest stalls and
// pending-close retries. This is a native topology probe, NOT real terminal,
// ShipIt installation, relaunch, or saved-session restoration coverage.
const cases = process.env.RADIUS_CLOSE_PROBE_LATE_VETO === '1'
  ? [{ mode: 'interrupted', split: false, heldReply: '', interrupt: 'late-veto' }]
  : process.env.RADIUS_CLOSE_PROBE_CRASH === '1'
  ? ['shell', 'guest', 'freeze'].map(interrupt => ({ mode: 'interrupted', split: false, heldReply: '', interrupt }))
  : process.env.RADIUS_CLOSE_PROBE_LATE === '1'
  ? ['quit', 'preinstall'].flatMap(mode => ['shell', 'guest'].map(heldReply => ({ mode, split: true, heldReply })))
  : ['quit', 'preinstall'].flatMap(mode => [false, true].map(split => ({ mode, split, heldReply: '' })))
for (const { mode, split, heldReply, interrupt } of cases) {
  test(`retained Space ${mode}, native split=${split}, held reply=${heldReply || 'none'}`, {
    skip: !process.env.RADIUS_ELECTRON_EXEC_PATH || !process.env.CODEX_VIRTUAL_DISPLAY_ID,
    timeout: 45_000,
  }, async () => {
    const dir = await mkdtemp(join(tmpdir(), 'retained-quit-'))
    const require = createRequire(import.meta.url)
    const { build } = createRequire(require.resolve('electron-vite'))('esbuild')
    await build({ entryPoints: [join(import.meta.dirname, interrupt ? 'fixtures/interrupted-close-electron.ts' : 'fixtures/retained-space-quit-electron.ts')],
      bundle: true, platform: 'node', format: 'esm', external: ['electron'], outfile: join(dir, 'probe.mjs') })
    const headers = process.env.RADIUS_NODE_HEADERS ?? join(homedir(), 'Library/Caches/node-gyp/44.2.0/include/node')
    execFileSync('/usr/bin/clang++', ['-std=c++17', '-shared', '-fPIC', '-undefined', 'dynamic_lookup', '-fobjc-arc',
      '-framework', 'AppKit', '-I', headers, join(import.meta.dirname, '../profiles/fixtures/space-activation-guard.mm'),
      '-o', join(dir, 'activation-guard.node')])
    const env = { ...process.env, RADIUS_SPACES_TEST_DIR: dir, RADIUS_CLOSE_PROBE_DIR: dir, RADIUS_CLOSE_PROBE_MODE: mode,
      RADIUS_CLOSE_PROBE_HOLD: heldReply, RADIUS_CLOSE_PROBE_INTERRUPT: interrupt ?? '',
      RADIUS_CLOSE_PROBE_SPLIT: split ? '1' : '0', RADIUS_SPACES_STABLE_HOST: '1' }
    delete env.ELECTRON_RUN_AS_NODE
    const child = spawn(resolve(env.RADIUS_ELECTRON_EXEC_PATH), [join(dir, 'probe.mjs'), '--use-mock-keychain',
      '--disable-background-networking'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout.on('data', chunk => { output += chunk }); child.stderr.on('data', chunk => { output += chunk })
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL') }, 30_000)
    const code = await new Promise((accept, reject) => { child.once('error', reject); child.once('exit', accept) })
      .finally(() => clearTimeout(timer))
    await writeFile(join(dir, 'runtime.log'), output)
    console.log(`Retained close evidence: ${dir}`)
    const events = await readFile(join(dir, 'events.jsonl'), 'utf8').catch(() => '')
    assert.equal(timedOut, false, `${events.includes('"event":"ready"') ? 'close' : 'setup'} stalled; ${dir}/events.jsonl`)
    assert.equal(code, 0, output)
    const result = JSON.parse(await readFile(join(dir, 'result.json'), 'utf8'))
    assert.equal(result.passed, true)
    console.log(JSON.stringify(result))
  })
}
