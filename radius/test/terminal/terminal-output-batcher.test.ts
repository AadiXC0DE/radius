import assert from 'node:assert/strict'
import test from 'node:test'

import { TerminalOutputBatcher } from '../../src/main/lib/terminal/terminal-output-batcher.ts'

test('interactive echo bypasses the bulk batching delay without reordering output', () => {
  const output: string[] = []
  const batcher = new TerminalOutputBatcher(data => output.push(data))
  batcher.enqueue('earlier')
  batcher.expectInteractiveOutput()
  batcher.enqueue('echo')
  assert.deepEqual(output, ['earlier', 'echo'])
  batcher.flush()
})

function createManualScheduler() {
  let scheduled: (() => void) | null = null
  let cancelled = false

  return {
    run() {
      const callback = scheduled
      scheduled = null
      if (!cancelled) callback?.()
    },
    schedule(callback: () => void) {
      scheduled = callback
      cancelled = false
      return () => {
        cancelled = true
      }
    },
  }
}

test('terminal output batcher coalesces ordered PTY chunks into one scheduled publish', () => {
  const scheduler = createManualScheduler()
  const published: string[] = []
  const batcher = new TerminalOutputBatcher((data) => published.push(data), {
    maxBatchChars: 1024,
    scheduleFlush: (callback) => scheduler.schedule(callback),
  })

  batcher.enqueue('one')
  batcher.enqueue('-two')

  assert.deepEqual(published, [])
  scheduler.run()
  assert.deepEqual(published, ['one-two'])
})

test('terminal output batcher flushes immediately at the size boundary', () => {
  const scheduler = createManualScheduler()
  const published: string[] = []
  const batcher = new TerminalOutputBatcher((data) => published.push(data), {
    maxBatchChars: 8,
    scheduleFlush: (callback) => scheduler.schedule(callback),
  })

  batcher.enqueue('1234')
  batcher.enqueue('5678')

  assert.deepEqual(published, ['12345678'])
  scheduler.run()
  assert.deepEqual(published, ['12345678'])
})

test('terminal output batcher partitions a chunk that crosses the size boundary', () => {
  const scheduler = createManualScheduler()
  const published: string[] = []
  const batcher = new TerminalOutputBatcher((data) => published.push(data), {
    maxBatchChars: 8,
    scheduleFlush: (callback) => scheduler.schedule(callback),
  })

  batcher.enqueue('123456')
  batcher.enqueue('7890')

  assert.deepEqual(published, ['12345678'])
  scheduler.run()
  assert.deepEqual(published, ['12345678', '90'])
})

test('terminal output batcher partitions one oversized PTY chunk', () => {
  const scheduler = createManualScheduler()
  const published: string[] = []
  const batcher = new TerminalOutputBatcher((data) => published.push(data), {
    maxBatchChars: 8,
    scheduleFlush: (callback) => scheduler.schedule(callback),
  })

  batcher.enqueue('1234567890abcdefgh')

  assert.deepEqual(published, ['12345678', '90abcdef'])
  scheduler.run()
  assert.deepEqual(published, ['12345678', '90abcdef', 'gh'])
  assert.ok(published.every((data) => data.length <= 8))
})

test('explicit terminal output flush publishes pending data exactly once', () => {
  const scheduler = createManualScheduler()
  const published: string[] = []
  const batcher = new TerminalOutputBatcher((data) => published.push(data), {
    maxBatchChars: 1024,
    scheduleFlush: (callback) => scheduler.schedule(callback),
  })

  batcher.enqueue('replay-safe')
  batcher.flush()
  scheduler.run()

  assert.deepEqual(published, ['replay-safe'])
})
