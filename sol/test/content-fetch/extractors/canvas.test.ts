import test from 'node:test'
import assert from 'node:assert/strict'

import { canvasLmsFetcher } from '../../../src/main/lib/content-fetch/fetchers/canvas-lms.ts'
import { CONTENT_FETCH_FLAGS } from '../../../src/main/lib/content-fetch/fetchers/feature-flags.ts'
import { recordContentFetch } from '../../../src/main/lib/content-fetch/fetchers/telemetry.ts'
import { setExecInTabForTesting } from '../../../src/main/lib/content-fetch/fetchers/webcontents-exec.ts'

type FakeFetchResponse = {
  status: number
  body: string
  headers?: Record<string, string>
}

function makeContext(responses: FakeFetchResponse[]) {
  const calls: Array<{ url: string; method: string }> = []
  const queue = [...responses]
  return {
    calls,
    ctx: {
      descriptor: {
        kind: 'browser-tab' as const,
        tabId: '42',
        tabIds: ['42'],
        url: 'https://school.instructure.com/courses/1/files/123',
        title: 'Canvas',
      },
      url: new URL('https://school.instructure.com/courses/1/files/123'),
      signal: new AbortController().signal,
      session: {
        async fetch(url: string, init?: RequestInit) {
          calls.push({ url, method: init?.method ?? 'GET' })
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

function stubExecInTab(result: unknown): string[] {
  const calls: string[] = []
  setExecInTabForTesting(async <T>(_tabId, code) => {
    calls.push(code)
    return JSON.stringify(result) as T
  })
  return calls
}

test.afterEach(() => {
  setExecInTabForTesting(null)
  ;(CONTENT_FETCH_FLAGS as { CANVAS_PDF: boolean }).CANVAS_PDF = true
})

test('canvasLmsFetcher returns a public PDF URL for a Canvas file', async () => {
  stubExecInTab({
    ok: true,
    fileId: '123',
    hasOverlay: true,
  })
  const { ctx, calls } = makeContext([
    {
      status: 200,
      body: JSON.stringify({ public_url: 'https://canvas-files.example/signed.pdf' }),
      headers: { 'content-type': 'application/json' },
    },
    {
      status: 200,
      body: '',
      headers: { 'content-type': 'application/pdf' },
    },
  ])

  const result = await canvasLmsFetcher.fetch(ctx)

  assert.equal(result.ok, true)
  assert.equal(result.ok && result.method, 'canvas-public-url')
  assert.equal(
    result.ok ? result.content.markdown : '',
    '# Canvas File\n\nhttps://canvas-files.example/signed.pdf',
  )
  assert.deepEqual(calls, [
    {
      url: 'https://school.instructure.com/api/v1/files/123/public_url',
      method: 'GET',
    },
    {
      url: 'https://canvas-files.example/signed.pdf',
      method: 'HEAD',
    },
  ])
})

test('canvasLmsFetcher returns benign validation when the flag is disabled', async () => {
  ;(CONTENT_FETCH_FLAGS as { CANVAS_PDF: boolean }).CANVAS_PDF = false
  const calls = stubExecInTab({
    ok: true,
    fileId: '123',
    hasOverlay: true,
  })
  const { ctx } = makeContext([])

  const result = await canvasLmsFetcher.fetch(ctx)

  assert.equal(result.ok, false)
  assert.equal(result.ok ? undefined : result.error.category, 'VALIDATION')
  assert.equal(result.ok ? undefined : result.error.message, 'Canvas PDF integration disabled')
  assert.equal(result.ok ? undefined : result.error.isBenign, true)
  assert.equal(calls.length, 0)
})

test('canvasLmsFetcher returns benign validation when the public URL is not a PDF', async () => {
  stubExecInTab({
    ok: true,
    fileId: '123',
    hasOverlay: true,
  })
  const { ctx } = makeContext([
    {
      status: 200,
      body: JSON.stringify({ public_url: 'https://canvas-files.example/file.txt' }),
      headers: { 'content-type': 'application/json' },
    },
    {
      status: 200,
      body: '',
      headers: { 'content-type': 'text/plain' },
    },
  ])

  const result = await canvasLmsFetcher.fetch(ctx)

  assert.equal(result.ok, false)
  assert.equal(result.ok ? undefined : result.error.category, 'VALIDATION')
  assert.equal(result.ok ? undefined : result.error.message, 'File is not a PDF')
  assert.equal(result.ok ? undefined : result.error.isBenign, true)
})
