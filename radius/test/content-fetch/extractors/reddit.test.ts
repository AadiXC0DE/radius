import test from 'node:test'
import assert from 'node:assert/strict'

import { redditFetcher } from '../../../src/main/lib/content-fetch/fetchers/reddit.ts'
import { recordContentFetch } from '../../../src/main/lib/content-fetch/fetchers/telemetry.ts'
import { setExecInTabForTesting } from '../../../src/main/lib/content-fetch/fetchers/webcontents-exec.ts'

function makeContext() {
  return {
    descriptor: {
      kind: 'browser-tab' as const,
      tabId: '42',
      tabIds: ['42'],
      url: 'https://www.reddit.com/r/test/comments/abc/thread/',
      title: 'Reddit',
    },
    url: new URL('https://www.reddit.com/r/test/comments/abc/thread/'),
    signal: new AbortController().signal,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    session: {} as any,
    log: {},
    telemetry: recordContentFetch,
    options: {},
  }
}

function stubExecInTab(result: unknown): void {
  setExecInTabForTesting(async <T>() => JSON.stringify(result) as T)
}

test.afterEach(() => {
  setExecInTabForTesting(null)
})

test('redditFetcher returns markdown for a thread title and comments', async () => {
  stubExecInTab({
    ok: true,
    title: 'Best debugging habits?',
    comments: ['Read the stack trace', 'Bisect the change'],
  })

  const result = await redditFetcher.fetch(makeContext())

  assert.equal(result.ok, true)
  assert.equal(result.ok && result.method, 'dom-shreddit')
  assert.equal(
    result.ok ? result.content.markdown : '',
    '# Reddit Thread\n\nBest debugging habits?\n\n## Comments\n\n- Read the stack trace\n- Bisect the change',
  )
})

test('redditFetcher.match accepts apex and subdomains of reddit.com', () => {
  const descriptor = { kind: 'browser-tab' as const, tabId: '42', tabIds: ['42'], url: '', title: '' }
  assert.equal(redditFetcher.match(new URL('https://reddit.com/r/test/comments/abc/'), descriptor), true)
  assert.equal(redditFetcher.match(new URL('https://www.reddit.com/r/test/comments/abc/'), descriptor), true)
  assert.equal(redditFetcher.match(new URL('https://old.reddit.com/r/test/comments/abc/'), descriptor), true)
})

test('redditFetcher.match rejects look-alike attacker domains', () => {
  const descriptor = { kind: 'browser-tab' as const, tabId: '42', tabIds: ['42'], url: '', title: '' }
  assert.equal(redditFetcher.match(new URL('https://fakereddit.com/r/test/'), descriptor), false)
  assert.equal(redditFetcher.match(new URL('https://reddit.com.attacker.com/r/test/'), descriptor), false)
  assert.equal(redditFetcher.match(new URL('https://notreddit.com/r/test/'), descriptor), false)
})

test('redditFetcher returns benign validation when no thread content is present', async () => {
  stubExecInTab({
    ok: false,
    category: 'VALIDATION',
    message: 'Not a Reddit thread page',
    isBenign: true,
  })

  const result = await redditFetcher.fetch(makeContext())

  assert.equal(result.ok, false)
  assert.equal(result.ok ? undefined : result.error.category, 'VALIDATION')
  assert.equal(result.ok ? undefined : result.error.message, 'Not a Reddit thread page')
  assert.equal(result.ok ? undefined : result.error.isBenign, true)
})
