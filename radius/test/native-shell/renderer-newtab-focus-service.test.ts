import assert from 'node:assert/strict'
import test from 'node:test'

import {
  NativeBrowserShellTabsSource,
  type NativeBrowserShellTabsSourceSnapshot,
} from '../../src/renderer/features/native-shell/native-browser-shell-tabs-source.ts'
import {
  RendererNewtabFocusService,
} from '../../src/renderer/features/tabs/runtime/renderer-newtab-focus-service.ts'

function snapshot(activeTabId: number | null): NativeBrowserShellTabsSourceSnapshot {
  return {
    workspaceRevision: 1,
    nativeRevision: 1,
    nativeLayoutRevision: 1,
    tabs: activeTabId === null ? [] : [{ tabId: activeTabId }],
    tabGroups: [],
    tabGroupSections: [],
    tabSlots: [],
    splitLayout: { slots: [], activeSlotId: null, focusedCellId: null },
    activeTabId,
    ready: true,
  } as unknown as NativeBrowserShellTabsSourceSnapshot
}

test('newtab focus service owns native requests, deduplication, and cancellation', () => {
  const requested: number[] = []
  const cancelledRequests: number[] = []
  const cancelledReasons: string[] = []
  let listener: ((payload: { targetTabId?: number | null; operationId?: string | null }) => void)
    | null = null
  let unsubscribed = 0
  let requestId = 0
  const source = new NativeBrowserShellTabsSource(snapshot(5))
  const service = new RendererNewtabFocusService({
    focusedSession: {
      cancelActive: (reason) => {
        cancelledReasons.push(reason)
        return true
      },
      cancelRequest: (id) => {
        cancelledRequests.push(id)
        return true
      },
      requestFocus: (targetTabId) => {
        requested.push(targetTabId)
        requestId += 1
        return { requestId, targetTabId }
      },
    },
    now: () => 100,
    subscribe: (nextListener) => {
      listener = nextListener
      return () => {
        listener = null
        unsubscribed += 1
      }
    },
  })
  const owner = {}

  service.bind(owner, source)
  assert.equal(service.schedule(5, { traceId: 'renderer-create' }), true)
  assert.deepEqual(requested, [5])

  assert.equal(service.schedule(6), true)
  assert.deepEqual(requested, [5, 6])
  assert.deepEqual(cancelledRequests, [1])

  assert.equal(service.accept(7, 'operation-1', 'mutation-ack'), true)
  assert.equal(service.accept(7, 'operation-1', 'duplicate'), false)
  assert.deepEqual(requested, [5, 6, 7])
  assert.deepEqual(cancelledRequests, [1, 2])

  listener?.({ targetTabId: 8, operationId: 'operation-2' })
  assert.deepEqual(requested, [5, 6, 7, 8])
  assert.deepEqual(cancelledRequests, [1, 2, 3])

  assert.equal(service.cancelActive('tab-close'), true)
  assert.deepEqual(cancelledReasons, ['tab-close'])
  assert.equal(service.release(owner), true)
  assert.equal(unsubscribed, 1)
})

test('newtab focus service fences stale native listeners', () => {
  const listeners: Array<(payload: { targetTabId?: number | null; operationId?: string | null }) => void> = []
  const requested: number[] = []
  const source = new NativeBrowserShellTabsSource(snapshot(1))
  const service = new RendererNewtabFocusService({
    focusedSession: {
      cancelActive: () => false,
      cancelRequest: () => false,
      requestFocus: (targetTabId) => {
        requested.push(targetTabId)
        return { requestId: requested.length, targetTabId }
      },
    },
    subscribe: (listener) => {
      listeners.push(listener)
      return () => {}
    },
  })
  const firstOwner = {}
  const secondOwner = {}

  service.bind(firstOwner, source)
  service.bind(secondOwner, source)
  listeners[0]?.({ targetTabId: 2, operationId: 'stale' })
  listeners[1]?.({ targetTabId: 3, operationId: 'current' })
  assert.deepEqual(requested, [3])
  assert.equal(service.release(firstOwner), false)
  assert.equal(service.release(secondOwner), true)
})
