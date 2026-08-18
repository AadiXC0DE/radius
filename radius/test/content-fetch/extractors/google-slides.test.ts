import test from 'node:test'
import assert from 'node:assert/strict'

import { CONTENT_FETCH_FLAGS } from '../../../src/main/lib/content-fetch/fetchers/feature-flags.ts'
import { googleSlidesFetcher } from '../../../src/main/lib/content-fetch/fetchers/google-slides.ts'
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
        url: 'https://docs.google.com/presentation/d/presentation-123/edit',
        title: 'Slides',
      },
      url: new URL('https://docs.google.com/presentation/d/presentation-123/edit'),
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

test.afterEach(() => {
  ;(CONTENT_FETCH_FLAGS as { USE_GOOGLE_SLIDES_HTMLPRESENT: boolean }).USE_GOOGLE_SLIDES_HTMLPRESENT = true
})

test('googleSlidesFetcher returns markdown for an htmlpresent response', async () => {
  const { ctx, calls } = makeContext([
    {
      status: 200,
      body: '<html><body><h1>Roadmap</h1><p>Launch plan</p></body></html>',
      headers: { 'content-type': 'text/html' },
    },
  ])

  const result = await googleSlidesFetcher.fetch(ctx)

  assert.equal(result.ok, true)
  assert.equal(result.ok && result.method, 'htmlpresent')
  assert.match(result.ok ? result.content.markdown : '', /Roadmap/)
  assert.match(result.ok ? result.content.markdown : '', /Launch plan/)
  assert.deepEqual(calls, ['https://docs.google.com/presentation/d/presentation-123/htmlpresent'])
})

test('googleSlidesFetcher returns a network error for non-2xx htmlpresent responses', async () => {
  const { ctx } = makeContext([
    { status: 403, body: 'forbidden' },
  ])

  const result = await googleSlidesFetcher.fetch(ctx)

  assert.equal(result.ok, false)
  assert.equal(result.ok ? undefined : result.error.category, 'NETWORK')
  assert.equal(result.ok ? undefined : result.error.message, 'HTMLPresent request failed')
  assert.equal(result.ok ? undefined : result.error.integrationName, 'google-slides')
  assert.equal(result.ok ? undefined : result.error.method, 'htmlpresent')
})

test('googleSlidesFetcher returns benign validation when the flag is disabled', async () => {
  ;(CONTENT_FETCH_FLAGS as { USE_GOOGLE_SLIDES_HTMLPRESENT: boolean }).USE_GOOGLE_SLIDES_HTMLPRESENT = false
  const { ctx, calls } = makeContext([
    { status: 200, body: '<html><body>Should not fetch</body></html>' },
  ])

  const result = await googleSlidesFetcher.fetch(ctx)

  assert.equal(result.ok, false)
  assert.equal(result.ok ? undefined : result.error.category, 'VALIDATION')
  assert.equal(result.ok ? undefined : result.error.message, 'Google Slides integration disabled')
  assert.equal(result.ok ? undefined : result.error.isBenign, true)
  assert.equal(calls.length, 0)
})
