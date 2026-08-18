import test from 'node:test'
import assert from 'node:assert/strict'

import { CONTENT_FETCH_FLAGS } from '../../../src/main/lib/content-fetch/fetchers/feature-flags.ts'
import { githubFetcher } from '../../../src/main/lib/content-fetch/fetchers/github.ts'
import { recordContentFetch } from '../../../src/main/lib/content-fetch/fetchers/telemetry.ts'
import { setExecInTabForTesting } from '../../../src/main/lib/content-fetch/fetchers/webcontents-exec.ts'

function makeContext(url = 'https://github.com/openai/codex/issues/42') {
  return {
    descriptor: {
      kind: 'browser-tab' as const,
      tabId: '42',
      tabIds: ['42'],
      url,
      title: 'GitHub',
    },
    url: new URL(url),
    signal: new AbortController().signal,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    session: {} as any,
    log: {},
    telemetry: recordContentFetch,
    options: {},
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
  ;(CONTENT_FETCH_FLAGS as { GITHUB_FETCH: boolean }).GITHUB_FETCH = true
})

test('githubFetcher returns markdown for an issue page', async () => {
  stubExecInTab({
    ok: true,
    title: 'Fix streaming renderer',
    body: 'The first report body',
    comments: ['The first report body', 'Additional context'],
  })

  const result = await githubFetcher.fetch(makeContext())

  assert.equal(result.ok, true)
  assert.equal(result.ok && result.method, 'dom-issue')
  assert.match(result.ok ? result.content.markdown : '', /# Fix streaming renderer/)
  assert.match(result.ok ? result.content.markdown : '', /The first report body/)
  assert.match(result.ok ? result.content.markdown : '', /---/)
  assert.match(result.ok ? result.content.markdown : '', /Additional context/)
})

test('githubFetcher returns benign validation when the flag is disabled', async () => {
  ;(CONTENT_FETCH_FLAGS as { GITHUB_FETCH: boolean }).GITHUB_FETCH = false
  const calls = stubExecInTab({
    ok: true,
    title: 'Should not run',
    body: '',
    comments: [],
  })

  const result = await githubFetcher.fetch(makeContext('https://github.com/openai/codex'))

  assert.equal(result.ok, false)
  assert.equal(result.ok ? undefined : result.error.category, 'VALIDATION')
  assert.equal(result.ok ? undefined : result.error.message, 'GitHub integration disabled')
  assert.equal(result.ok ? undefined : result.error.isBenign, true)
  assert.equal(calls.length, 0)
})
