import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { captureDirectory, createCaptureDirectory, stopOwnedRecorder } from '../lib/restore-capture-process.mjs'

test('capture outputs are unique per fixture and generation and reject stale files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'radius-recorder-test-'))
  const first = await createCaptureDirectory(root, '/fixtures/run-one', 1)
  await writeFile(join(first, 'ready'), 'stale')
  await assert.rejects(createCaptureDirectory(root, '/fixtures/run-one', 1), { code: 'EEXIST' })
  assert.notEqual(first, await createCaptureDirectory(root, '/fixtures/run-two', 1))
  assert.notEqual(first, captureDirectory(root, '/fixtures/run-one', 2))
})

for (const ignoreTerm of [false, true]) test(`hung owned recorder is terminated and awaited (ignore SIGTERM=${ignoreTerm})`, async () => {
  const root = await mkdtemp(join(tmpdir(), 'radius-recorder-stop-'))
  const child = spawn(process.execPath, ['-e', `${ignoreTerm ? "process.on('SIGTERM',()=>{});" : ''}process.stdout.write('ready');setInterval(()=>{},1000)`], { stdio: ['ignore', 'pipe', 'pipe'] })
  const stopped = new Promise(resolve => child.once('close', (code, signal) => resolve({ code, signal })))
  try {
    await once(child.stdout, 'data')
    await assert.rejects(stopOwnedRecorder({ child, stopped, stopFile: join(root, 'stop'), graceMs: 30, terminationMs: 80 }), /forced cleanup cannot count/)
    const exit = await stopped
    assert.equal(exit.signal, ignoreTerm ? 'SIGKILL' : 'SIGTERM')
    assert(child.stdout.destroyed && child.stderr.destroyed, 'Child pipes close before cleanup returns')
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    await stopped
  }
})

test('natural recorder exit is returned without a process signal', async () => {
  const root = await mkdtemp(join(tmpdir(), 'radius-recorder-natural-'))
  const child = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' })
  const stopped = new Promise(resolve => child.once('close', (code, signal) => resolve({ code, signal })))
  assert.deepEqual(await stopOwnedRecorder({ child, stopped, stopFile: join(root, 'stop') }), { code: 0, signal: null })
})
