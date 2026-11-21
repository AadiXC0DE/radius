import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { inspectorClient } from '../../src/renderer/features/chat/inspector/inspector-client'
import type { ChatInspectorApi, ChatInspectorSnapshot } from '../../src/shared/chat/inspector'

test('remounts and concurrent surfaces share one client without losing mutations', async () => {
  const dom = new JSDOM('', { pretendToBeVisual: true })
  const previous = { window: globalThis.window, document: globalThis.document }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document })
  let reads = 0
  const snapshot: ChatInspectorSnapshot = { conversationId: 'chat', workspace: null, attachments: [], pullRequests: [], primaryPullRequestKey: null, updatedAt: 1 }
  const api: ChatInspectorApi = async request => {
    if (request.action === 'get') reads++
    return { ...snapshot, updatedAt: request.action === 'attach' ? 2 : 1 }
  }
  const releases: (() => void)[] = []
  try {
    const first = inspectorClient(api, 'chat')
    const release = first.subscribe(() => {})
    release() // React StrictMode cleanup before immediate resubscribe.
    releases.push(first.subscribe(() => {}))
    const second = inspectorClient(api, 'chat')
    releases.push(second.subscribe(() => {}))
    await first.refresh()
    assert.equal(reads, 1)
    assert.equal(first.getSnapshot(), second.getSnapshot())
    await second.mutate({ action: 'attach', kind: 'link', target: 'https://example.com' })
    assert.equal(first.getSnapshot().snapshot?.updatedAt, 2)
    const other = inspectorClient(api, 'other')
    assert.equal(other.getSnapshot().snapshot, null)
  } finally {
    releases.forEach(release => release())
    Object.assign(globalThis, previous)
    dom.window.close()
  }
})
