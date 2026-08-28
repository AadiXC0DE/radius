import assert from 'node:assert/strict'
import test from 'node:test'

import { TerminalOutputBatcher } from '../../src/main/lib/terminal/terminal-output-batcher.ts'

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
