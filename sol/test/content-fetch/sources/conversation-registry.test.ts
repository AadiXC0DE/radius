import test from 'node:test'
import assert from 'node:assert/strict'

import {
  clearAllSources,
  dropSourcesController,
  getSourcesController,
  snapshotSources,
} from '../../../src/main/lib/content-fetch/conversation-sources-registry.ts'
import {
  resolveTabAttachments,
} from '../../../src/main/lib/content-fetch/resolve-tab-attachments.ts'
import {
  setRendererTransport,
} from '../../../src/main/lib/content-fetch/content-fetch-controller.ts'
import type { BrowserTabAttachmentDescriptor } from '../../../../../packages/contracts/src/index.ts'

test('per-conversation registry returns the same controller across calls', () => {
  clearAllSources()
  const a = getSourcesController('conv-1')
  const b = getSourcesController('conv-1')
  const c = getSourcesController('conv-2')
  assert.equal(a, b)
  assert.notEqual(a, c)
  dropSourcesController('conv-1')
  const d = getSourcesController('conv-1')
  assert.notEqual(a, d)
  clearAllSources()
})

test('resolveTabAttachments registers each successful resolution as a citation source', async () => {
  clearAllSources()
  setRendererTransport(async (req) => ({
    ok: true,
    requestId: req.requestId,
    tabId: req.tabId,
    url: 'https://example.com/article',
    title: 'Hello',
    payload: '<html><body><main><h1>Hello</h1><p>Body</p></main></body></html>',
    payloadBytes: 100,
    conversionStrategy: 'convertHTMLToMarkdown',
    linkStyle: 'inline',
    durationMs: 5,
  }))
  try {
    const descriptor: BrowserTabAttachmentDescriptor = {
      kind: 'browser-tab',
      tabId: 'tab:1',
      tabIds: ['tab:1'],
      url: 'https://example.com/article',
    }
    const resolved = await resolveTabAttachments([descriptor], { conversationId: 'conv-3' })
    assert.equal(resolved.length, 1)
    const sources = snapshotSources('conv-3')
    assert.equal(sources.length, 1)
    assert.equal(sources[0].sourceId, 1)
    assert.equal(sources[0].canonicalUrl, 'https://example.com/article')
    assert.match(sources[0].snippet, /Hello/)
  } finally {
    setRendererTransport(null)
    clearAllSources()
  }
})

test('failed attachments are NOT registered as sources', async () => {
  clearAllSources()
  setRendererTransport(async (req) => ({
    ok: false,
    requestId: req.requestId,
    tabId: req.tabId,
    code: 'extractorTimeout',
    message: 'too slow',
  }))
  try {
    const descriptor: BrowserTabAttachmentDescriptor = {
      kind: 'browser-tab',
      tabId: 'tab:9',
      tabIds: ['tab:9'],
      url: 'https://slow.example.com',
    }
    const resolved = await resolveTabAttachments([descriptor], { conversationId: 'conv-4' })
    assert.equal(resolved.length, 1)
    assert.equal(resolved[0].error?.code, 'extractorTimeout')
    const sources = snapshotSources('conv-4')
    assert.equal(sources.length, 0)
  } finally {
    setRendererTransport(null)
    clearAllSources()
  }
})
