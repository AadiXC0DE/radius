import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RendererNativeTabMutationAckService,
} from '../../src/renderer/features/tabs/runtime/renderer-native-tab-mutation-ack-service.ts'

function ack(operationId: string): BrowserShellElectronWebContentsTabMutationAck {
  return {
    acceptedLayoutRevision: 1,
    acceptedRevision: 1,
    activeTabId: 1,
    affectedTabIds: [1],
    cause: {
      label: 'test',
      operationId,
      source: 'radius',
    },
    createdTabs: [],
    orderedTabIds: [1],
  }
}

test('native mutation acknowledgement subscription lives outside React', () => {
  let listener: ((value: BrowserShellElectronWebContentsTabMutationAck) => void) | null = null
  let unsubscribeCount = 0
  const received: string[] = []
  const service = new RendererNativeTabMutationAckService({
    subscribe: (nextListener) => {
      listener = nextListener
      return () => {
        listener = null
        unsubscribeCount += 1
      }
    },
  })
  const owner = {}

  service.bind(owner, {
    enabled: true,
    onAck: (value) => received.push(value.cause.operationId ?? ''),
  })
  listener?.(ack('first'))

  service.bind(owner, {
    enabled: true,
    onAck: (value) => received.push(`updated:${value.cause.operationId ?? ''}`),
  })
  listener?.(ack('second'))

  assert.deepEqual(received, ['first', 'updated:second'])
  assert.equal(unsubscribeCount, 0)

  service.bind(owner, {
    enabled: false,
    onAck: () => {
      throw new Error('disabled binding must not receive acknowledgements')
    },
  })
  assert.equal(listener, null)
  assert.equal(unsubscribeCount, 1)
  assert.equal(service.release(owner), true)
})

test('native mutation acknowledgement service fences an obsolete owner', () => {
  const listeners: Array<(value: BrowserShellElectronWebContentsTabMutationAck) => void> = []
  const received: string[] = []
  const service = new RendererNativeTabMutationAckService({
    subscribe: (listener) => {
      listeners.push(listener)
      return () => {}
    },
  })
  const firstOwner = {}
  const secondOwner = {}

  service.bind(firstOwner, {
    enabled: true,
    onAck: () => received.push('first'),
  })
  service.bind(secondOwner, {
    enabled: true,
    onAck: () => received.push('second'),
  })

  listeners[0]?.(ack('stale'))
  listeners[1]?.(ack('current'))
  assert.deepEqual(received, ['second'])
  assert.equal(service.release(firstOwner), false)
  assert.equal(service.release(secondOwner), true)
})
