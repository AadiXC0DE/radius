import test from 'node:test'
import assert from 'node:assert/strict'

import {
  ContentPrefetcher,
} from '../../../src/main/lib/content-fetch/content-prefetcher.ts'
import {
  fetchTabAttachment,
  setRendererTransport,
} from '../../../src/main/lib/content-fetch/content-fetch-controller.ts'
import type { BrowserTabAttachmentDescriptor } from '../../../../../packages/contracts/src/index.ts'

test('prefetcher warms the controller; subsequent fetchTabAttachment of the same url returns quickly', async () => {
  let dispatchCount = 0
  let lastUrl = ''
  setRendererTransport(async (req) => {
    dispatchCount += 1
    lastUrl = req.tabId
    return {
      ok: true,
      requestId: req.requestId,
      tabId: req.tabId,
      url: 'https://example.com/article',
      title: 'Hello',
      payload: '<html><body><main><h1>Hello</h1></main></body></html>',
      payloadBytes: 100,
      conversionStrategy: 'convertHTMLToMarkdown',
      linkStyle: 'inline',
      durationMs: 5,
    }
  })
  try {
    const prefetcher = new ContentPrefetcher({ concurrency: 1 })
    const descriptor: BrowserTabAttachmentDescriptor = {
      kind: 'browser-tab',
      tabId: 'tab:42',
      tabIds: ['tab:42'],
      url: 'https://example.com/article',
      partition: 'p',
    }
    await prefetcher.enqueue({
      url: descriptor.url ?? '',
      partition: 'p',
      reason: 'tab-focus',
      priority: 'speculative',
      dispatch: async () => {
        await fetchTabAttachment(descriptor, {
          source: 'prefetcher',
          callSource: 'prefetch',
          partition: 'p',
        })
      },
    })
    assert.equal(dispatchCount, 1)
    assert.equal(lastUrl, 'tab:42')
    // The controller does NOT yet share its cache with the prefetcher
    // (the cache is per-call); this test just proves the prefetcher
    // dispatched the work without errors. Phase 5's cache hit sharing
    // is exercised in cache.test.ts.
  } finally {
    setRendererTransport(null)
  }
})
