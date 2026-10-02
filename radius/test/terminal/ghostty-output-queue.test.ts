import assert from 'node:assert/strict'
import test from 'node:test'
import { OutputQueue } from '../../../packages/ghostty-terminal/src/output-queue.ts'

test('cooperative output is lossless, ordered, bounded per slice and applies backpressure', async () => {
  const parts: string[] = [], pressure: boolean[] = []
  const queue = new OutputQueue(data => { assert(data.length <= 16 * 1024); parts.push(String(data)) }, paused => pressure.push(paused))
  const payload = '日本語👩‍💻'.repeat(100_000)
  queue.enqueue(payload); queue.enqueue('tail')
  assert.deepEqual(pressure, [true])
  await queue.flush()
  assert.equal(parts.join(''), payload + 'tail')
  assert.deepEqual(pressure, [true, false])
  assert.equal(queue.pendingCharacters, 0)
})

test('one broken parser does not strand other terminals', async () => {
  const error = new Error('parser failure'), failures: unknown[] = [], output: string[] = []
  const broken = new OutputQueue(() => { throw error }, () => {}, e => failures.push(e))
  const healthy = new OutputQueue(data => output.push(String(data)), () => {})
  broken.enqueue('bad'); healthy.enqueue('good')
  await assert.rejects(broken.flush(), /parser failure/)
  await healthy.flush()
  assert.deepEqual(output, ['good']); assert.deepEqual(failures, [error])
  assert.equal(broken.pendingCharacters, 3)
  broken.clear()
})

test('queues share turns and disposal releases pressure and pending flushes', async () => {
  const order: string[] = [], pressure: boolean[] = []
  const a = new OutputQueue(() => order.push('a'), p => pressure.push(p))
  const b = new OutputQueue(() => order.push('b'), () => {})
  a.enqueue('x'.repeat(600_000)); b.enqueue('y')
  await b.flush()
  assert(order.indexOf('b') < 2)
  const flush = a.flush(); a.clear(); await flush
  assert.deepEqual(pressure, [true, false])
})
