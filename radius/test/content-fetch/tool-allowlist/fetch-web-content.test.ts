import test from 'node:test'
import assert from 'node:assert/strict'

import {
  FETCH_WEB_CONTENT_DESCRIPTION,
  defaultAllowlistFromPatterns,
  fetchGithubFirstPage,
  fetchLinearFirstPage,
  fetchLinkedinFirstPage,
  globToRegex,
  runFetchWebContent,
  runFetchWebContentFromMap,
} from '../../../src/main/lib/chat/agent-tools/fetch-web-content.ts'
import {
  setRendererTransport,
} from '../../../src/main/lib/content-fetch/content-fetch-controller.ts'

test('fetch_web_content tool description matches Dia verbatim', () => {
  assert.match(FETCH_WEB_CONTENT_DESCRIPTION, /Purpose: Fetch and extract content from one or more web URLs\./)
  assert.match(FETCH_WEB_CONTENT_DESCRIPTION, /Never re-fetch a URL whose content has already been provided/)
})

test('globToRegex matches * properly without crossing query/fragment boundaries', () => {
  const re = globToRegex('https://*.example.com/*')
  assert.equal(re.test('https://www.example.com/path/to/page'), true)
  assert.equal(re.test('https://other.com/path'), false)
})

test('defaultAllowlistFromPatterns lets matching URLs through and rejects others', () => {
  const allow = defaultAllowlistFromPatterns(['https://docs.example.com/*', 'https://api.example.com/*'])
  assert.equal(allow('https://docs.example.com/foo'), true)
  assert.equal(allow('https://api.example.com/v1/x'), true)
  assert.equal(allow('https://other.com/'), false)
  assert.equal(allow('http://docs.example.com/foo'), false) // http rejected
})

test('runFetchWebContentFromMap respects allowlist (rejects without dispatch)', () => {
  const remembered = new Set<string>()
  const result = runFetchWebContentFromMap(
    { urls: ['https://blocked.com/page'] },
    new Map(),
    {
      isAllowed: defaultAllowlistFromPatterns(['https://allowed.com/*']),
      remembered,
    },
  )
  assert.equal(result.items.length, 1)
  assert.equal(result.items[0].ok, false)
  if (!result.items[0].ok) assert.equal(result.items[0].reason, 'allowlist-miss')
  assert.equal(remembered.has('https://blocked.com/page'), true) // remembered to prevent retry
})

test('runFetchWebContentFromMap dedupes against already-attached URLs', () => {
  const remembered = new Set<string>(['https://a.com/'])
  const result = runFetchWebContentFromMap(
    { urls: ['https://a.com/'] },
    new Map([['https://a.com/', '<html><body><p>x</p></body></html>']]),
    { remembered, isAllowed: () => true },
  )
  assert.equal(result.items[0].ok, false)
  if (!result.items[0].ok) assert.equal(result.items[0].reason, 'duplicate')
})

test('runFetchWebContentFromMap returns markdown for allowed URLs and remembers them', () => {
  const remembered = new Set<string>()
  const result = runFetchWebContentFromMap(
    { urls: ['https://docs.example.com/article'] },
    new Map([
      [
        'https://docs.example.com/article',
        '<html><body><main><h1>Hello</h1><p>Body</p></main></body></html>',
      ],
    ]),
    { remembered, isAllowed: () => true },
  )
  assert.equal(result.items[0].ok, true)
  if (result.items[0].ok) {
    assert.match(result.items[0].contentMarkdown, /Hello/)
    assert.match(result.items[0].contentMarkdown, /Body/)
  }
  assert.equal(remembered.has('https://docs.example.com/article'), true)
})

test('runFetchWebContent forwards to the content-fetch controller via the renderer transport', async () => {
  let dispatchCount = 0
  setRendererTransport(async (req) => {
    dispatchCount += 1
    return {
      ok: true,
      requestId: req.requestId,
      tabId: req.tabId,
      url: 'https://allowed.com/',
      title: 'Allowed',
      payload: '<html><body><main><p>Live page</p></main></body></html>',
      payloadBytes: 100,
      conversionStrategy: 'convertHTMLToMarkdown',
      linkStyle: 'inline',
      durationMs: 5,
    }
  })
  try {
    const result = await runFetchWebContent({ urls: ['https://allowed.com/'] }, {
      isAllowed: () => true,
    })
    assert.equal(dispatchCount, 1)
    assert.equal(result.items[0].ok, true)
    if (result.items[0].ok) {
      assert.match(result.items[0].contentMarkdown, /Live page/)
    }
  } finally {
    setRendererTransport(null)
  }
})

test('runFetchWebContent surfaces ContentFetchError as fetch-failed item', async () => {
  setRendererTransport(async (req) => ({
    ok: false,
    requestId: req.requestId,
    tabId: req.tabId,
    code: 'excessiveHTMLPayload',
    message: 'too big',
  }))
  try {
    const result = await runFetchWebContent({ urls: ['https://big.com/'] }, { isAllowed: () => true })
    assert.equal(result.items[0].ok, false)
    if (!result.items[0].ok) {
      assert.equal(result.items[0].reason, 'fetch-failed')
      assert.equal(result.items[0].code, 'excessiveHTMLPayload')
    }
  } finally {
    setRendererTransport(null)
  }
})

test('siblings only fire on their own host (LinkedIn / GitHub / Linear)', async () => {
  const a = await fetchLinkedinFirstPage('https://example.com/foo')
  assert.equal(a.items[0].ok, false)
  if (!a.items[0].ok) assert.equal(a.items[0].reason, 'allowlist-miss')
  const b = await fetchGithubFirstPage('https://example.com/foo')
  assert.equal(b.items[0].ok, false)
  const c = await fetchLinearFirstPage('https://example.com/foo')
  assert.equal(c.items[0].ok, false)
})
