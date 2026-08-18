import test from 'node:test'
import assert from 'node:assert/strict'

import { CONTENT_FETCH_FLAGS } from '../../../src/main/lib/content-fetch/fetchers/feature-flags.ts'
import { googleSheetsFetcher } from '../../../src/main/lib/content-fetch/fetchers/google-sheets.ts'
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
        url: 'https://docs.google.com/spreadsheets/d/sheet-123/edit',
        title: 'Sheet',
      },
      url: new URL('https://docs.google.com/spreadsheets/d/sheet-123/edit'),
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
  ;(CONTENT_FETCH_FLAGS as { USE_GOOGLE_SHEETS_INTEGRATION: boolean }).USE_GOOGLE_SHEETS_INTEGRATION = true
})

test('googleSheetsFetcher returns markdown for an HTML export response', async () => {
  const { ctx, calls } = makeContext([
    {
      status: 200,
      body: '<html><body><h1>Budget</h1><table><tr><td>Q1</td><td>100</td></tr></table></body></html>',
      headers: { 'content-type': 'text/html' },
    },
  ])

  const result = await googleSheetsFetcher.fetch(ctx)

  assert.equal(result.ok, true)
  assert.equal(result.ok && result.method, 'html-export')
  assert.match(result.ok ? result.content.markdown : '', /Budget/)
  assert.match(result.ok ? result.content.markdown : '', /Q1/)
  assert.deepEqual(calls, ['https://docs.google.com/spreadsheets/d/sheet-123/export?format=html'])
})

test('googleSheetsFetcher returns a network error for non-2xx HTML exports', async () => {
  const { ctx } = makeContext([
    { status: 500, body: 'server error' },
  ])

  const result = await googleSheetsFetcher.fetch(ctx)

  assert.equal(result.ok, false)
  assert.equal(result.ok ? undefined : result.error.category, 'NETWORK')
  assert.equal(result.ok ? undefined : result.error.message, 'Sheets export request failed')
  assert.equal(result.ok ? undefined : result.error.integrationName, 'google-sheets')
  assert.equal(result.ok ? undefined : result.error.method, 'html-export')
})

test('googleSheetsFetcher returns benign validation when the flag is disabled', async () => {
  ;(CONTENT_FETCH_FLAGS as { USE_GOOGLE_SHEETS_INTEGRATION: boolean }).USE_GOOGLE_SHEETS_INTEGRATION = false
  const { ctx, calls } = makeContext([
    { status: 200, body: '<html><body>Should not fetch</body></html>' },
  ])

  const result = await googleSheetsFetcher.fetch(ctx)

  assert.equal(result.ok, false)
  assert.equal(result.ok ? undefined : result.error.category, 'VALIDATION')
  assert.equal(result.ok ? undefined : result.error.message, 'Google Sheets integration disabled')
  assert.equal(result.ok ? undefined : result.error.isBenign, true)
  assert.equal(calls.length, 0)
})
