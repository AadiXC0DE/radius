import test from 'node:test'
import assert from 'node:assert/strict'

import {
  fetchTabAttachment,
  fetchTabAttachmentFromHTML,
  pickExtractor,
  setRendererTransport,
} from '../../../src/main/lib/content-fetch/content-fetch-controller.ts'
import type { ExtractRequest, ExtractResponse } from '../../../src/shared/content-fetch/tab-attachment-contracts.ts'
import type { BrowserTabAttachmentDescriptor } from '../../../../../packages/contracts/src/index.ts'

test('pickExtractor returns the generic extractor when nothing else matches', () => {
  const extractor = pickExtractor('https://example.com/post/1')
  assert.ok(extractor)
  assert.equal(extractor.name, 'generic')
})

test('fetchTabAttachmentFromHTML produces markdown via the generic path', () => {
  const descriptor: BrowserTabAttachmentDescriptor = {
    kind: 'browser-tab',
    tabId: 'tab:42',
    tabIds: ['tab:42'],
    url: 'https://example.com/post/1',
    title: 'Example Post',
  }
  const html = `
    <html>
      <body>
        <main>
          <h1>Example Post</h1>
          <p>Hello, <strong>world</strong>.</p>
        </main>
      </body>
    </html>
  `
  const { fetched, resolved } = fetchTabAttachmentFromHTML(descriptor, html)
  assert.match(fetched.webContent, /^# Example Post\n\nHello, \*\*world\*\*\.\n$/)
  assert.equal(resolved.descriptor, descriptor)
  assert.equal(resolved.title, 'Example Post')
  assert.equal(resolved.canonicalUrl, 'https://example.com/post/1')
  assert.match(resolved.urlTransformHash, /^[0-9a-f]{8}$/)
  assert.equal(resolved.linkStyle, 'inline')
  assert.equal(resolved.truncated, false)
  assert.deepEqual(fetched.methods, ['generic-from-html'])
})

test('fetchTabAttachment routes through the renderer transport and the generic extractor', async () => {
  const calls: ExtractRequest[] = []
  setRendererTransport(async (request: ExtractRequest): Promise<ExtractResponse> => {
    calls.push(request)
    return {
      ok: true,
      requestId: request.requestId,
      tabId: request.tabId,
      url: 'https://example.com',
      title: 'Live Title',
      payload: '<html><body><main><p>Live page body</p></main></body></html>',
      payloadBytes: 100,
      conversionStrategy: 'convertHTMLToMarkdown',
      linkStyle: 'inline',
      durationMs: 12,
    }
  })

  try {
    const descriptor: BrowserTabAttachmentDescriptor = {
      kind: 'browser-tab',
      tabId: 'tab:7',
      tabIds: ['tab:7'],
      url: 'https://example.com',
    }
    const { resolved } = await fetchTabAttachment(descriptor, {
      source: 'user-attached-tab',
      callSource: 'chat',
    })
    assert.equal(calls.length, 1)
    assert.equal(calls[0].tabId, 'tab:7')
    assert.match(resolved.contentMarkdown, /Live page body/)
    assert.equal(resolved.title, 'Live Title')
    assert.deepEqual(resolved.methods, ['generic'])
  } finally {
    setRendererTransport(null)
  }
})

test('fetchTabAttachment surfaces ContentFetchError when the renderer fails', async () => {
  setRendererTransport(async (request: ExtractRequest): Promise<ExtractResponse> => ({
    ok: false,
    requestId: request.requestId,
    tabId: request.tabId,
    code: 'excessiveHTMLPayload',
    message: 'too big',
  }))
  try {
    const descriptor: BrowserTabAttachmentDescriptor = {
      kind: 'browser-tab',
      tabId: 'tab:1',
      tabIds: ['tab:1'],
      url: 'https://huge.example.com',
    }
    await assert.rejects(
      fetchTabAttachment(descriptor, { source: 'user-attached-tab', callSource: 'chat' }),
      (err: Error) => /excessiveHTMLPayload|too big/.test(err.message),
    )
  } finally {
    setRendererTransport(null)
  }
})

test('fetchTabAttachment throws invalidState when transport not registered', async () => {
  setRendererTransport(null)
  const descriptor: BrowserTabAttachmentDescriptor = {
    kind: 'browser-tab',
    tabId: 'tab:1',
    tabIds: ['tab:1'],
    url: 'https://example.com',
  }
  await assert.rejects(
    fetchTabAttachment(descriptor, { source: 'user-attached-tab', callSource: 'chat' }),
    (err: Error) => /Renderer transport not initialised/.test(err.message),
  )
})
