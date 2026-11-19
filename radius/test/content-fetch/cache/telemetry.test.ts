import test from 'node:test'
import assert from 'node:assert/strict'

import {
  ContentFetchCache,
} from '../../../src/main/lib/content-fetch/content-fetch-cache.ts'
import {
  resetTelemetrySink,
  setTelemetrySink,
  type TelemetryEvent,
} from '../../../src/main/lib/content-fetch/telemetry.ts'
import {
  runFetchWebContent,
  runFetchWebContentFromMap,
} from '../../../src/main/lib/chat/agent-tools/fetch-web-content.ts'
import {
  fetchTabAttachment,
  setRendererTransport,
} from '../../../src/main/lib/content-fetch/content-fetch-controller.ts'
import type { ExtractRequest, ExtractResponse } from '../../../src/shared/content-fetch/tab-attachment-contracts.ts'

const FRESH = {
  methods: ['x'],
  conversionStrategy: 'convertHTMLToMarkdown' as const,
  urlTransformHash: 'h',
  linkStyle: 'inline' as const,
  webContent: 'body',
  prefetchExpiry: Date.now() + 60_000,
  maxRefreshPeriod: 60_000,
  maxAliveRefreshPeriod: 600_000,
}

test('cache emits cache_hit / cache_miss telemetry events', () => {
  const events: TelemetryEvent[] = []
  setTelemetrySink((e) => events.push(e))
  const cache = new ContentFetchCache()
  const key = { partition: 'p', urlTransformHash: 'h', conversionStrategy: 'convertHTMLToMarkdown' as const }

  cache.get(key) // miss
  cache.set(key, FRESH)
  cache.get(key) // hit

  const names = events.map((e) => e.name)
  assert.ok(names.includes('inspector.tab-context.cache_miss'), `events=${names.join(',')}`)
  assert.ok(names.includes('inspector.tab-context.cache_hit'), `events=${names.join(',')}`)
  resetTelemetrySink()
})

test('fetch_web_content tool emits allowlist_miss + fetch_web_content events', () => {
  const events: TelemetryEvent[] = []
  setTelemetrySink((e) => events.push(e))

  runFetchWebContentFromMap(
    { urls: ['https://blocked.com/page', 'https://allowed.com/page'] },
    new Map([['https://allowed.com/page', '<html><body><p>x</p></body></html>']]),
    { isAllowed: (u) => u.includes('allowed') },
  )

  const names = events.map((e) => e.name)
  assert.ok(names.includes('inspector.tab-context.tool.allowlist_miss'), `events=${names.join(',')}`)
  assert.ok(names.includes('inspector.tab-context.tool.fetch_web_content'), `events=${names.join(',')}`)
  assert.doesNotMatch(JSON.stringify(events), /blocked\.com|allowed\.com/)
  resetTelemetrySink()
})

// These events go to Sentry logs and metrics. Each test below drives a
// production path with a page URL, in the error text too, and checks that no
// captured event names the page.
const PRIVATE_PAGE = /private-(?:ok|fail|blocked)\.example|account\/42|session=abc/

function pageTransport(failingHost: string) {
  return async (request: ExtractRequest): Promise<ExtractResponse> => {
    const url = request.tabId.replace(/^fwc:/, '')
    if (url.includes(failingHost)) {
      return { ok: false, requestId: request.requestId, tabId: request.tabId, code: 'tabClosedDuringFetch', message: `Tab closed while reading ${url}` }
    }
    return {
      ok: true, requestId: request.requestId, tabId: request.tabId, url, title: 'Account',
      payload: '<html><body><main><p>Balance</p></main></body></html>', payloadBytes: 60,
      conversionStrategy: 'convertHTMLToMarkdown', linkStyle: 'inline', durationMs: 3,
    }
  }
}

test('fetchTabAttachment telemetry does not name the page on success or failure', async () => {
  const events: TelemetryEvent[] = []
  setTelemetrySink((e) => events.push(e))
  setRendererTransport(pageTransport('private-fail.example'))
  try {
    const okUrl = 'https://private-ok.example/account/42?session=abc'
    await fetchTabAttachment(
      { kind: 'browser-tab', tabId: okUrl, tabIds: [okUrl], url: okUrl },
      { source: 'user-attached-tab', callSource: 'chat' },
    )
    const failUrl = 'https://private-fail.example/account/42?session=abc'
    await assert.rejects(
      fetchTabAttachment(
        { kind: 'browser-tab', tabId: failUrl, tabIds: [failUrl], url: failUrl },
        { source: 'user-attached-tab', callSource: 'chat' },
      ),
      (error: Error) => error.message.includes(failUrl),
    )

    const fetch = events.find((e) => e.name === 'inspector.tab-context.fetch')
    assert.ok(fetch, `events=${events.map((e) => e.name).join(',')}`)
    assert.deepEqual(Object.keys(fetch.attributes ?? {}).sort(), ['bytes', 'elapsedMs', 'extractor', 'methods'])
    const failed = events.find((e) => e.name === 'inspector.tab-context.error.tabClosedDuringFetch')
    assert.ok(failed, `events=${events.map((e) => e.name).join(',')}`)
    assert.deepEqual(failed.attributes, { extractor: 'generic' })
    assert.doesNotMatch(JSON.stringify(events), PRIVATE_PAGE)
  } finally {
    setRendererTransport(null)
    resetTelemetrySink()
  }
})

test('fetch_web_content tool telemetry does not name the page on any outcome', async () => {
  const events: TelemetryEvent[] = []
  setTelemetrySink((e) => events.push(e))
  setRendererTransport(pageTransport('private-fail.example'))
  try {
    const result = await runFetchWebContent(
      { urls: [
        'http://private-blocked.example/account/42?session=abc',
        'https://private-ok.example/account/42/tool?session=abc',
        'https://private-fail.example/account/42/tool?session=abc',
      ] },
    )
    // The model still gets the URL and the error text back; only telemetry drops them.
    assert.deepEqual(result.items.map((item) => item.ok ? 'ok' : item.reason), ['allowlist-miss', 'ok', 'fetch-failed'])
    assert.match(JSON.stringify(result.items[2]), /private-fail\.example/)

    const names = events.map((e) => e.name)
    for (const name of [
      'inspector.tab-context.tool.allowlist_miss',
      'inspector.tab-context.tool.fetch_web_content',
      'inspector.tab-context.fetch',
      'inspector.tab-context.error.tabClosedDuringFetch',
    ]) assert.ok(names.includes(name as TelemetryEvent['name']), `missing ${name}; events=${names.join(',')}`)
    assert.doesNotMatch(JSON.stringify(events), PRIVATE_PAGE)
  } finally {
    setRendererTransport(null)
    resetTelemetrySink()
  }
})

test('default telemetry sink writes [TELEMETRY] entries to .cursor/tab-context-debug.log', async () => {
  // Reset to default so we exercise the production path.
  resetTelemetrySink()
  const { tabContextDebugLog } = await import('../../../src/main/lib/content-fetch/debug-log.ts')
  const { promises: fs } = await import('node:fs')
  // Truncate the log so this test sees only its own writes.
  await fs.writeFile(tabContextDebugLog.path, '', 'utf8').catch(() => undefined)

  const cache = new ContentFetchCache()
  const key = { partition: 'p-default', urlTransformHash: 'hh', conversionStrategy: 'convertHTMLToMarkdown' as const }
  cache.set(key, FRESH)
  cache.get(key) // hit

  // Give the async append a moment to flush.
  await new Promise((r) => setTimeout(r, 50))
  const body = await fs.readFile(tabContextDebugLog.path, 'utf8').catch(() => '')
  assert.match(body, /\[TELEMETRY\] inspector\.tab-context\.cache_hit/)
})
