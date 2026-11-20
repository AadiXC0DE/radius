import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { Writable } from 'node:stream'
import test from 'node:test'
import { waitForNativeFixture } from '../lib/native-fixture-process.mjs'

async function fixture(t, source) {
  const child = spawn(process.execPath, ['-e', source], { detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
  t.after(() => { if (child.exitCode === null && child.signalCode === null) try { process.kill(-child.pid, 'SIGKILL') } catch {} })
  const log = new Writable({ write(_chunk, _encoding, done) { done() } })
  child.stdout.pipe(log, { end: false }); child.stderr.pipe(log, { end: false })
  await once(child.stdout, 'data') // Signal handlers are installed before the timeout begins.
  return { child, log }
}

test('native fixture normal exit is retained and output is closed', { timeout: 5_000 }, async t => {
  const { child, log } = await fixture(t, "process.stdout.write('ready');setTimeout(()=>process.exit(0),100)")
  assert.deepEqual(await waitForNativeFixture(child, log, { timeoutMs: 2_000 }), { code: 0, signal: null })
  assert.equal(log.writableFinished, true)
})

test('native fixture timeout waits for SIGTERM cleanup and remains a failure', { timeout: 5_000 }, async t => {
  const { child, log } = await fixture(t, "process.stdout.write('ready');setInterval(()=>{},1000)")
  await assert.rejects(waitForNativeFixture(child, log, { phase: 'test', timeoutMs: 50, killGraceMs: 500 }), /forced cleanup is not a pass/)
  assert.equal(child.signalCode, 'SIGTERM')
  assert.equal(log.writableFinished, true)
})

test('SIGTERM-ignoring native fixture is killed and its pipes close before rejection', { timeout: 5_000 }, async t => {
  const { child, log } = await fixture(t, "process.on('SIGTERM',()=>{});process.stdout.write('ready');setInterval(()=>{},1000)")
  await assert.rejects(waitForNativeFixture(child, log, { phase: 'test', timeoutMs: 50, killGraceMs: 500 }), /forced cleanup is not a pass/)
  assert.equal(child.signalCode, 'SIGKILL')
  assert.equal(log.writableFinished, true)
  assert.throws(() => process.kill(child.pid, 0), { code: 'ESRCH' })
})
