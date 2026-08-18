import test from 'node:test'
import assert from 'node:assert/strict'

import { youtubeTranscriptFetcher } from '../../../src/main/lib/content-fetch/fetchers/youtube-transcript.ts'
import { setExecInTabForTesting } from '../../../src/main/lib/content-fetch/fetchers/webcontents-exec.ts'
import { recordContentFetch } from '../../../src/main/lib/content-fetch/fetchers/telemetry.ts'

function makeContext() {
  return {
    descriptor: {
      kind: 'browser-tab' as const,
      tabId: '42',
      tabIds: ['42'],
      url: 'https://www.youtube.com/watch?v=abc123',
      title: 'Video',
    },
    url: new URL('https://www.youtube.com/watch?v=abc123'),
    signal: new AbortController().signal,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    session: {} as any,
    log: {},
    telemetry: recordContentFetch,
    options: {},
  }
}

function stubExecInTab(results: unknown[]): string[] {
  const calls: string[] = []
  const queue = [...results]
  setExecInTabForTesting(async <T>(_tabId, code) => {
    calls.push(code)
    const next = queue.shift()
    if (next instanceof Error) throw next
    return JSON.stringify(next) as T
  })
  return calls
}

test.afterEach(() => {
  setExecInTabForTesting(null)
})

test('youtubeTranscriptFetcher.match accepts apex and subdomains of youtube.com', () => {
  const descriptor = { kind: 'browser-tab' as const, tabId: '42', tabIds: ['42'], url: '', title: '' }
  assert.equal(youtubeTranscriptFetcher.match(new URL('https://youtube.com/watch?v=abc123'), descriptor), true)
  assert.equal(youtubeTranscriptFetcher.match(new URL('https://www.youtube.com/watch?v=abc123'), descriptor), true)
  assert.equal(youtubeTranscriptFetcher.match(new URL('https://m.youtube.com/watch?v=abc123'), descriptor), true)
})

test('youtubeTranscriptFetcher.match rejects look-alike attacker domains', () => {
  const descriptor = { kind: 'browser-tab' as const, tabId: '42', tabIds: ['42'], url: '', title: '' }
  assert.equal(youtubeTranscriptFetcher.match(new URL('https://notyoutube.com/watch?v=abc123'), descriptor), false)
  assert.equal(youtubeTranscriptFetcher.match(new URL('https://youtube.com.attacker.com/watch?v=abc123'), descriptor), false)
  assert.equal(youtubeTranscriptFetcher.match(new URL('https://fakeyoutube.com/watch?v=abc123'), descriptor), false)
})

test('youtubeTranscriptFetcher.match rejects non-watch paths', () => {
  const descriptor = { kind: 'browser-tab' as const, tabId: '42', tabIds: ['42'], url: '', title: '' }
  assert.equal(youtubeTranscriptFetcher.match(new URL('https://www.youtube.com/feed/subscriptions'), descriptor), false)
})

test('youtubeTranscriptFetcher returns markdown for a transcript result', async () => {
  stubExecInTab([
    {
      ok: true,
      hasTranscript: true,
      languageCode: 'en',
      transcript: '[0:00] Hello\n[0:05] World',
    },
  ])

  const result = await youtubeTranscriptFetcher.fetch(makeContext())

  assert.equal(result.ok, true)
  assert.equal(result.ok && result.method, 'dom-transcript')
  assert.equal(
    result.ok ? result.content.markdown : '',
    '# YouTube Transcript\n\nLanguage: en\n\n[0:00] Hello\n[0:05] World',
  )
})

test('youtubeTranscriptFetcher falls back to video details on transcript timeout', async () => {
  const calls = stubExecInTab([
    {
      ok: false,
      category: 'NOT_FOUND',
      message: 'Timed out waiting for transcript open button',
      isBenign: true,
    },
    {
      ok: true,
      title: 'Fallback title',
      author: 'Creator',
      description: 'Description body',
      viewCount: '123',
      publishDate: '2026-05-01',
    },
  ])

  const result = await youtubeTranscriptFetcher.fetch(makeContext())

  assert.equal(result.ok, true)
  assert.equal(result.ok && result.method, 'player-response')
  assert.match(result.ok ? result.content.markdown : '', /# Fallback title/)
  assert.match(result.ok ? result.content.markdown : '', /- Author: Creator/)
  assert.equal(calls.length, 2)
})

test('youtubeTranscriptFetcher returns benign validation when not on a watch page', async () => {
  const calls = stubExecInTab([
    {
      ok: false,
      category: 'VALIDATION',
      message: 'Not on YouTube watch page',
      isBenign: true,
    },
  ])

  const result = await youtubeTranscriptFetcher.fetch(makeContext())

  assert.equal(result.ok, false)
  assert.equal(result.ok ? undefined : result.error.category, 'VALIDATION')
  assert.equal(result.ok ? undefined : result.error.message, 'Not on YouTube watch page')
  assert.equal(result.ok ? undefined : result.error.isBenign, true)
  assert.equal(calls.length, 1)
})

test('youtubeTranscriptFetcher falls back to video details when transcript trigger is disabled', async () => {
  const calls = stubExecInTab([
    {
      ok: false,
      category: 'NOT_FOUND',
      message: 'Transcript trigger is disabled',
      isBenign: true,
    },
    {
      ok: true,
      title: 'Disabled-trigger fallback',
      author: 'Creator',
      description: 'Description body',
      viewCount: '99',
      publishDate: '2026-05-09',
    },
  ])

  const result = await youtubeTranscriptFetcher.fetch(makeContext())

  assert.equal(result.ok, true)
  assert.equal(result.ok && result.method, 'player-response')
  assert.match(result.ok ? result.content.markdown : '', /# Disabled-trigger fallback/)
  assert.equal(calls.length, 2)
})
