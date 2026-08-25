import assert from 'node:assert/strict'
import test from 'node:test'

import { createPendingOpenUrlQueue } from '../../src/preload/lib/pending-open-url-queue.ts'

test('retains cold-launch URL requests until the renderer subscribes', () => {
  const queue = createPendingOpenUrlQueue()
  const received: string[] = []

  queue.receive({ url: 'https://example.com/cold-start' })
  queue.subscribe((request) => received.push(request.url))

  assert.deepEqual(received, ['https://example.com/cold-start'])
})

test('delivers queued requests once, then forwards live requests', () => {
  const queue = createPendingOpenUrlQueue()
  const firstSubscriber: string[] = []
  const secondSubscriber: string[] = []

  queue.receive({ url: 'https://example.com/queued' })
  const unsubscribe = queue.subscribe((request) => firstSubscriber.push(request.url))
  queue.subscribe((request) => secondSubscriber.push(request.url))
  queue.receive({ url: 'https://example.com/live' })
  unsubscribe()
  queue.receive({ url: 'https://example.com/after-unsubscribe' })

  assert.deepEqual(firstSubscriber, [
    'https://example.com/queued',
    'https://example.com/live',
  ])
  assert.deepEqual(secondSubscriber, [
    'https://example.com/live',
    'https://example.com/after-unsubscribe',
  ])
})

test('bounds pre-subscription requests and ignores invalid payloads', () => {
  const queue = createPendingOpenUrlQueue(2)
  const received: string[] = []

  queue.receive(undefined)
  queue.receive({ url: '' })
  queue.receive({ url: 'https://example.com/oldest' })
  queue.receive({ url: 'https://example.com/middle' })
  queue.receive({ url: 'https://example.com/newest' })
  queue.subscribe((request) => received.push(request.url))

  assert.deepEqual(received, [
    'https://example.com/middle',
    'https://example.com/newest',
  ])
})
