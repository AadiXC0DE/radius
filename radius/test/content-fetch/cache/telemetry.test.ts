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
  runFetchWebContentFromMap,
} from '../../../src/main/lib/chat/agent-tools/fetch-web-content.ts'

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
  // These events go to Sentry logs and metrics; they must not say which page was read.
  assert.doesNotMatch(JSON.stringify(events), /blocked\.com|allowed\.com/)
  resetTelemetrySink()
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
