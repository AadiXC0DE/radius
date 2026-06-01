/**
 * Bench runner — measures fetch latency, payload size, conversion latency,
 * token count, and cache hit/miss for a fixture or live URL. Appends a
 * single CSV row to stdout (the script tee's into `.cursor/tab-context-bench.csv`).
 *
 * Usage:
 *   node --experimental-strip-types test/content-fetch/tools/bench.ts <fixture|url>
 */

import { promises as fs } from 'node:fs'
import path from 'node:path'

import { fetchTabAttachmentFromHTML } from '../../../src/main/lib/content-fetch/content-fetch-controller.ts'
import { getTokenizerRegistry } from '../../../src/main/lib/content-fetch/tokenizer.ts'
import { findScrapingRule } from '../../../src/main/lib/content-fetch/html-scraping-rules-provider.ts'
import { siteExtractFromHTML } from '../../../src/main/lib/content-fetch/extractors/site-extractor-factory.ts'
import {
  ContentFetchCache,
} from '../../../src/main/lib/content-fetch/content-fetch-cache.ts'
import { getURLTransform } from '../../../src/main/lib/content-fetch/url-rewriting-utilities.ts'
import '../../../src/main/lib/content-fetch/extractors/index.ts'

const FIXTURE_DIR = path.resolve(import.meta.dirname, '..', 'fixtures')

async function loadFixture(name: string): Promise<{ html: string; url: string } | null> {
  const dir = path.join(FIXTURE_DIR, name)
  try {
    const html = await fs.readFile(path.join(dir, 'raw.html'), 'utf8')
    const meta = JSON.parse(await fs.readFile(path.join(dir, 'metadata.json'), 'utf8')) as { url: string | null }
    return { html, url: meta.url ?? `fixture:${name}` }
  } catch {
    return null
  }
}

async function loadFromUrl(url: string): Promise<{ html: string; url: string } | null> {
  try {
    const resp = await fetch(url)
    if (!resp.ok) return null
    return { html: await resp.text(), url }
  } catch {
    return null
  }
}

function nowMs(): number {
  return Number(process.hrtime.bigint() / 1_000_000n)
}

async function main(): Promise<void> {
  const target = process.argv[2]
  if (!target) {
    console.error('[tab-context] usage: bench.ts <fixture|url>')
    process.exit(2)
  }

  let payload: { html: string; url: string } | null = null
  let fetchMs = 0
  if (/^https?:\/\//i.test(target)) {
    const start = nowMs()
    payload = await loadFromUrl(target)
    fetchMs = nowMs() - start
  } else {
    payload = await loadFixture(target)
  }
  if (!payload) {
    console.error(`[tab-context] could not load target "${target}"`)
    process.exit(2)
  }

  const cache = new ContentFetchCache({ capacity: 4 })
  const transform = getURLTransform()
  const canonicalUrl = transform.transform(payload.url)
  const urlTransformHash = transform.hash(payload.url)

  const cacheKey = {
    partition: 'bench',
    urlTransformHash,
    conversionStrategy: 'convertHTMLToMarkdown' as const,
  }

  // Cold extraction.
  const convertStart = nowMs()
  const rule = findScrapingRule(canonicalUrl)
  const result = rule
    ? siteExtractFromHTML(rule, payload.html, canonicalUrl, undefined)
    : { markdown: fetchTabAttachmentFromHTML(
        { kind: 'browser-tab', tabId: 'bench', tabIds: ['bench'], url: canonicalUrl },
        payload.html,
      ).fetched.webContent, matchedSelector: undefined }
  const convertMs = nowMs() - convertStart

  cache.set(cacheKey, {
    methods: ['bench'],
    conversionStrategy: 'convertHTMLToMarkdown',
    urlTransformHash,
    linkStyle: 'inline',
    webContent: result.markdown,
    prefetchExpiry: Date.now() + 60_000,
    maxRefreshPeriod: 60_000,
    maxAliveRefreshPeriod: 600_000,
  })

  // Warm read.
  const cacheStart = nowMs()
  const hit = cache.get(cacheKey)
  const cacheLookupMs = nowMs() - cacheStart

  const tokenizer = getTokenizerRegistry().resolve('pi')
  const tokens = tokenizer.encode(result.markdown).tokenCount

  const ts = new Date().toISOString()
  const row = [
    ts,
    JSON.stringify(target),
    fetchMs,
    payload.html.length,
    convertMs,
    tokens,
    hit ? 'HIT' : 'MISS',
    cacheLookupMs,
  ].join(',')
  console.log(row)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
