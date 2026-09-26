import assert from 'node:assert/strict'
import test from 'node:test'

import type { BrowserShellAgentAuthStatuses } from '../../src/shared/agent-auth/contracts.ts'
import {
  RendererAgentAuthStatusStore,
  type RendererAgentAuthStatusApi,
} from '../../src/renderer/features/chat/host/renderer-agent-auth-status-store.ts'

function statuses(connected: boolean): BrowserShellAgentAuthStatuses {
  return {
    inspector: { connected },
  } as BrowserShellAgentAuthStatuses
}

test('agent auth status is owned by one renderer-window subscription', async () => {
  let resolveInitial: ((value: BrowserShellAgentAuthStatuses) => void) | null = null
  let eventListener: ((value: BrowserShellAgentAuthStatuses) => void) | null = null
  let unsubscribeCount = 0
  const api: RendererAgentAuthStatusApi = {
    getAgentAuthStatuses: () => new Promise((resolve) => {
      resolveInitial = resolve
    }),
    onAgentAuthChanged: (listener) => {
      eventListener = listener
      return () => { unsubscribeCount += 1 }
    },
  }
  const store = new RendererAgentAuthStatusStore(api)
  const changes: BrowserShellAgentAuthStatuses[] = []
  store.subscribeChanged((value) => changes.push(value))

  assert.equal(store.start(), true)
  assert.equal(store.start(), false)
  eventListener?.(statuses(true))
  resolveInitial?.(statuses(false))
  await Promise.resolve()

  assert.equal(store.getSnapshot().statuses?.inspector.connected, true)
  assert.equal(store.getSnapshot().hydrated, true)
  assert.equal(changes.length, 1)
  assert.equal(store.dispose(), true)
  assert.equal(unsubscribeCount, 1)
})
