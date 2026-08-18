import test from 'node:test'
import assert from 'node:assert/strict'

import type { Session } from 'electron'

import {
  fetcherAsExtractor,
  setSessionResolverForTesting,
  __test,
} from '../../../src/main/lib/content-fetch/fetchers/extractor-adapter.ts'
import { setTabContextFlag } from '../../../src/main/lib/content-fetch/feature-flags.ts'
import type {
  ContentFetcher,
  ContentFetchResult,
} from '../../../src/main/lib/content-fetch/fetchers/types.ts'
import { ContentFetchError as FetcherError } from '../../../src/main/lib/content-fetch/fetchers/errors.ts'
import type { ExtractorContext } from '../../../src/main/lib/content-fetch/content-fetch-controller.ts'

// Build a minimal fake fetcher for the adapter to wrap. Each test
// passes its own match() / fetch() to control the path being exercised.
function makeFakeFetcher(opts: {
  name?: string
  matchResult?: boolean
  fetchResult?: ContentFetchResult
}): ContentFetcher {
  return {
    name: opts.name ?? 'test-fetcher',
    version: '1',
    match: () => opts.matchResult ?? true,
    fetch: async () => opts.fetchResult ?? { ok: true, content: { markdown: 'stub md' }, method: 'stub' },
  }
}

function makeExtractorContext(url = 'https://github.com/foo/bar/issues/1'): ExtractorContext {
  return {
    descriptor: {
      kind: 'browser-tab',
      tabId: '42',
      tabIds: ['42'],
      url,
      title: 'Tab title',
    },
    options: {
      source: 'user-attached-tab',
      callSource: 'chat',
    },
    // The adapter's run() doesn't call ctx.acquire (that's the
    // selector-extractor path). Stub returns a never-resolving promise.
    acquire: (() => new Promise(() => {})) as ExtractorContext['acquire'],
  }
}

test.afterEach(() => {
  setSessionResolverForTesting(null)
  // Restore default flags conservatively: anything we flipped in a
  // test is reset to the package's default state so tests stay isolated.
  setTabContextFlag('tab-context-github', true)
})

test('match() returns FETCHER_PRIORITY (200) when flag is on and fetcher.match returns true', () => {
  const extractor = fetcherAsExtractor(
    makeFakeFetcher({ matchResult: true }),
    { featureFlagKey: 'tab-context-github' },
  )
  setTabContextFlag('tab-context-github', true)
  assert.equal(extractor.match('https://github.com/foo/bar/issues/1'), __test.FETCHER_PRIORITY)
  assert.equal(__test.FETCHER_PRIORITY, 200)
})

test('match() returns undefined when flag is off (regardless of fetcher.match)', () => {
  const extractor = fetcherAsExtractor(
    makeFakeFetcher({ matchResult: true }),
    { featureFlagKey: 'tab-context-github' },
  )
  setTabContextFlag('tab-context-github', false)
  assert.equal(extractor.match('https://github.com/foo/bar/issues/1'), undefined)
})

test('match() returns undefined when fetcher.match returns false', () => {
  const extractor = fetcherAsExtractor(
    makeFakeFetcher({ matchResult: false }),
    { featureFlagKey: 'tab-context-github' },
  )
  setTabContextFlag('tab-context-github', true)
  assert.equal(extractor.match('https://example.com/'), undefined)
})

test('match() returns undefined for invalid URL strings', () => {
  const extractor = fetcherAsExtractor(
    makeFakeFetcher({ matchResult: true }),
    { featureFlagKey: 'tab-context-github' },
  )
  setTabContextFlag('tab-context-github', true)
  assert.equal(extractor.match('not a url'), undefined)
})

test('match() with featureFlagKey=null skips flag check entirely', () => {
  const extractor = fetcherAsExtractor(
    makeFakeFetcher({ matchResult: true }),
    { featureFlagKey: null },
  )
  // Even if we flip every flag off, an unguarded fetcher still matches.
  setTabContextFlag('tab-context-github', false)
  assert.equal(extractor.match('https://github.com/foo/bar/issues/1'), __test.FETCHER_PRIORITY)
})

test('run() translates ok:true result into Extractor return shape', async () => {
  const extractor = fetcherAsExtractor(
    makeFakeFetcher({
      name: 'github',
      fetchResult: {
        ok: true,
        content: { markdown: '# title\n\nbody', raw: '{}', mediaType: 'application/json' },
        method: 'dom-issue',
      },
    }),
    { featureFlagKey: 'tab-context-github' },
  )
  setSessionResolverForTesting(() => ({} as unknown as Session))

  const out = await extractor.run(makeExtractorContext())

  assert.equal(out.markdown, '# title\n\nbody')
  assert.deepEqual(out.methods, ['github', 'fetcher:github@v1'])
  assert.equal(out.title, 'Tab title')
})

test('run() throws radius ContentFetchError when fetcher returns ok:false (non-benign)', async () => {
  const fetcherErr = new FetcherError('NETWORK', 'upstream blew up', {
    integrationName: 'github',
    method: 'dom-issue',
  })
  const extractor = fetcherAsExtractor(
    makeFakeFetcher({
      name: 'github',
      fetchResult: { ok: false, error: fetcherErr },
    }),
    { featureFlagKey: 'tab-context-github' },
  )
  setSessionResolverForTesting(() => ({} as unknown as Session))

  await assert.rejects(
    () => extractor.run(makeExtractorContext()),
    /github.*upstream blew up/,
  )
})

test('run() falls back to generic extractor when fetcher returns benign ok:false', async () => {
  // VALIDATION/PARSING errors marked isBenign:true mean "this page
  // shape isn't my flavor" (e.g. reddit homepage when the fetcher only
  // handles thread pages). The adapter should NOT throw — it should
  // fall through to the generic extractor so the agent still gets some
  // page markdown.
  const fetcherErr = new FetcherError('VALIDATION', 'Not a Reddit thread page', {
    integrationName: 'reddit',
    method: 'dom-thread-page-shreddit',
    isBenign: true,
  })
  const extractor = fetcherAsExtractor(
    makeFakeFetcher({
      name: 'reddit',
      fetchResult: { ok: false, error: fetcherErr },
    }),
    { featureFlagKey: 'tab-context-reddit' },
  )
  setSessionResolverForTesting(() => ({} as unknown as Session))

  // The generic extractor will call ctx.acquire(); we stub it to
  // return a tiny html doc the html2markdown layer can chew on.
  const ctx = makeExtractorContext('https://www.reddit.com/')
  ctx.acquire = (async () => ({
    ok: true,
    requestId: 'test',
    tabId: '42',
    url: 'https://www.reddit.com/',
    title: 'Reddit',
    payload:
      '<html><head><title>Reddit</title></head><body><h1>front page</h1><p>hello world</p></body></html>',
    payloadBytes: 200,
    conversionStrategy: 'turndown',
    linkStyle: 'none',
    durationMs: 5,
  })) as unknown as ExtractorContext['acquire']

  const out = await extractor.run(ctx)

  assert.ok(typeof out.markdown === 'string' && out.markdown.length > 0,
    'fallback should return non-empty markdown from generic extractor')
  assert.ok(
    out.methods.some((m) => m.startsWith('fetcher:reddit@v') && m.includes('fellthrough-validation')),
    `methods should record the fellthrough; got ${JSON.stringify(out.methods)}`,
  )
  assert.ok(out.methods.includes('reddit'), 'methods should still tag the originating fetcher')
})

test('run() throws tabClosedDuringFetch when session resolver throws', async () => {
  const extractor = fetcherAsExtractor(
    makeFakeFetcher({}),
    { featureFlagKey: 'tab-context-github' },
  )
  setSessionResolverForTesting(() => {
    throw new (class extends Error {
      readonly code = 'tabClosedDuringFetch'
      constructor() { super('no live tab') }
    })()
  })

  await assert.rejects(() => extractor.run(makeExtractorContext()))
})

test('translateFetcherError maps every category to a radius code', () => {
  const cases: Array<['NETWORK' | 'NOT_FOUND' | 'PARSING' | 'TIMEOUT' | 'VALIDATION' | 'INTERNAL', string]> = [
    ['NETWORK', 'invalidResponseStatusCode'],
    ['NOT_FOUND', 'unsupportedURL'],
    ['PARSING', 'invalidResponseData'],
    ['TIMEOUT', 'extractorTimeout'],
    ['VALIDATION', 'unsupportedURL'],
    ['INTERNAL', 'extractorThrew'],
  ]
  for (const [category, expectedCode] of cases) {
    const fetcherErr = new FetcherError(category, 'msg')
    const radiusErr = __test.translateFetcherError(fetcherErr, 'test-fetcher')
    assert.equal(radiusErr.code, expectedCode, `${category} → ${expectedCode}`)
    assert.match(radiusErr.message, /test-fetcher.*msg/)
  }
})
