import test from 'node:test'
import assert from 'node:assert/strict'

import { googleDocsFetcher } from '../../../src/main/lib/content-fetch/fetchers/google-docs.ts'
import { CONTENT_FETCH_FLAGS } from '../../../src/main/lib/content-fetch/fetchers/feature-flags.ts'
import { recordContentFetch } from '../../../src/main/lib/content-fetch/fetchers/telemetry.ts'

type FakeFetchResponse = {
  status: number
  body: string
  headers?: Record<string, string>
}

function makeContext(responses: FakeFetchResponse[]) {
  const calls: string[] = []
  const queue = [...responses]
  return {
    calls,
    ctx: {
      descriptor: {
        kind: 'browser-tab' as const,
        tabId: '1',
        tabIds: ['1'],
        url: 'https://docs.google.com/document/d/doc-123/edit',
        title: 'Doc',
      },
      url: new URL('https://docs.google.com/document/d/doc-123/edit'),
      signal: new AbortController().signal,
      session: {
        async fetch(url: string) {
          calls.push(url)
          const next = queue.shift()
          if (!next) throw new Error('unexpected fetch')
          return new Response(next.body, {
            status: next.status,
            headers: next.headers,
          })
        },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any,
      log: {},
      telemetry: recordContentFetch,
      options: {},
    },
  }
}

test('googleDocsFetcher returns markdown for a mobilebasic response', async () => {
  const { ctx, calls } = makeContext([
    {
      status: 200,
      body: '<html><body><h1>Title</h1><p>Hello world</p></body></html>',
      headers: { 'content-type': 'text/html' },
    },
  ])

  const result = await googleDocsFetcher.fetch(ctx)

  assert.equal(result.ok, true)
  assert.equal(result.ok && result.method, 'mobilebasic')
  assert.match(result.ok ? result.content.markdown : '', /Title/)
  assert.match(result.ok ? result.content.markdown : '', /Hello world/)
  assert.deepEqual(calls, ['https://docs.google.com/document/d/doc-123/mobilebasic'])
})

test('googleDocsFetcher falls back to export when mobilebasic fails', async () => {
  const { ctx, calls } = makeContext([
    { status: 500, body: 'server error' },
    { status: 200, body: '# Exported\n\nMarkdown body' },
  ])

  const result = await googleDocsFetcher.fetch(ctx)

  assert.equal(result.ok, true)
  assert.equal(result.ok && result.method, 'export')
  assert.equal(result.ok ? result.content.markdown : '', '# Exported\n\nMarkdown body')
  assert.deepEqual(calls, [
    'https://docs.google.com/document/d/doc-123/mobilebasic',
    'https://docs.google.com/feeds/download/documents/export/Export?format=md&id=doc-123',
  ])
})

test('googleDocsFetcher returns an error when mobilebasic and export fail', async () => {
  const { ctx } = makeContext([
    { status: 500, body: 'server error' },
    { status: 404, body: 'not found' },
  ])

  const result = await googleDocsFetcher.fetch(ctx)

  assert.equal(result.ok, false)
  assert.equal(result.ok ? undefined : result.error.category, 'NETWORK')
  assert.equal(result.ok ? undefined : result.error.integrationName, 'google-docs')
  assert.equal(result.ok ? undefined : result.error.method, 'export')
})

test('googleDocsFetcher skips mobilebasic when the flag is disabled', async () => {
  ;(CONTENT_FETCH_FLAGS as { USE_GOOGLE_DOCS_MOBILEBASIC: boolean }).USE_GOOGLE_DOCS_MOBILEBASIC = false
  const { ctx, calls } = makeContext([
    { status: 200, body: '# Export only' },
  ])

  const result = await googleDocsFetcher.fetch(ctx)

  assert.equal(result.ok, true)
  assert.equal(result.ok && result.method, 'export')
  assert.deepEqual(calls, [
    'https://docs.google.com/feeds/download/documents/export/Export?format=md&id=doc-123',
  ])
})

test.afterEach(() => {
  ;(CONTENT_FETCH_FLAGS as { USE_GOOGLE_DOCS_MOBILEBASIC: boolean }).USE_GOOGLE_DOCS_MOBILEBASIC = true
})
