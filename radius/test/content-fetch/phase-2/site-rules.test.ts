import test from 'node:test'
import assert from 'node:assert/strict'

import {
  findScrapingRule,
  listScrapingRules,
} from '../../../src/main/lib/content-fetch/html-scraping-rules-provider.ts'
import {
  pickExtractor,
  setRendererTransport,
  fetchTabAttachment,
} from '../../../src/main/lib/content-fetch/content-fetch-controller.ts'
import '../../../src/main/lib/content-fetch/extractors/index.ts'
import type { ExtractRequest } from '../../../src/shared/content-fetch/tab-attachment-contracts.ts'
import type { BrowserTabAttachmentDescriptor } from '@inspector/contracts'

test('rules registry has notion / github / reddit / linkedin / google-serp', () => {
  const names = listScrapingRules().map((r) => r.name).sort()
  assert.deepEqual(
    names.filter((n) => ['notion', 'github', 'reddit', 'linkedin', 'google-serp'].includes(n)).sort(),
    ['github', 'google-serp', 'linkedin', 'notion', 'reddit'],
  )
})

test('findScrapingRule routes by URL', () => {
  assert.equal(findScrapingRule('https://github.com/foo/bar/issues/1')?.name, 'github')
  assert.equal(findScrapingRule('https://www.notion.so/My-Page-abc')?.name, 'notion')
  assert.equal(findScrapingRule('https://www.reddit.com/r/javascript/comments/1')?.name, 'reddit')
  assert.equal(findScrapingRule('https://www.linkedin.com/in/someone/')?.name, 'linkedin')
  assert.equal(findScrapingRule('https://www.google.com/search?q=hi')?.name, 'google-serp')
  assert.equal(findScrapingRule('https://example.com/'), undefined)
})

test('Notion rule carries the analytics-tab pre-injection JS + readiness XPath', () => {
  const rule = findScrapingRule('https://www.notion.so/Project-abc')
  assert.ok(rule)
  assert.equal(rule.isReadyXPath, "//*[@id='arc-notion-analytics-ready']")
  assert.match(rule.javaScriptCode ?? '', /clickAnalyticsTab/)
  assert.match(rule.javaScriptCode ?? '', /arc-notion-analytics-ready/)
})

test('Google SERP rule renders with reference-style links', () => {
  const rule = findScrapingRule('https://www.google.com/search?q=node')
  assert.ok(rule)
  assert.equal(rule.linkStyle, 'reference')
})

test('pickExtractor prefers a site extractor over generic', () => {
  const generic = pickExtractor('https://example.com/anywhere')
  assert.equal(generic?.name, 'generic')
  const github = pickExtractor('https://github.com/foo/bar')
  assert.equal(github?.name, 'github')
  const reddit = pickExtractor('https://www.reddit.com/r/javascript')
  assert.equal(reddit?.name, 'reddit')
})

test('Notion extractor forwards isReady XPath + pre-injection JS to the renderer', async () => {
  const calls: ExtractRequest[] = []
  setRendererTransport(async (request) => {
    calls.push(request)
    return {
      ok: true,
      requestId: request.requestId,
      tabId: request.tabId,
      url: 'https://www.notion.so/MyPage',
      title: 'My Page',
      payload: '<html><body><div class="notion-page-content"><p>Notion content body</p></div></body></html>',
      payloadBytes: 100,
      conversionStrategy: 'convertHTMLToMarkdown',
      linkStyle: 'inline',
      durationMs: 5,
      readinessHit: true,
    }
  })
  try {
    const descriptor: BrowserTabAttachmentDescriptor = {
      kind: 'browser-tab',
      tabId: 'tab:1',
      tabIds: ['tab:1'],
      url: 'https://www.notion.so/MyPage',
    }
    const { resolved } = await fetchTabAttachment(descriptor, {
      source: 'user-attached-tab',
      callSource: 'chat',
    })
    assert.equal(calls.length, 1)
    assert.equal(calls[0].isReadyXPath, "//*[@id='arc-notion-analytics-ready']")
    assert.match(calls[0].preInjectionJS ?? '', /clickAnalyticsTab/)
    assert.match(resolved.contentMarkdown, /Notion content body/)
    assert.deepEqual(resolved.methods, ['notion', 'rule:notion@v1'])
  } finally {
    setRendererTransport(null)
  }
})

test('GitHub extractor scrapes issue-viewer-container', async () => {
  setRendererTransport(async (request) => ({
    ok: true,
    requestId: request.requestId,
    tabId: request.tabId,
    url: 'https://github.com/foo/bar/issues/42',
    title: 'Bug: thing breaks',
    payload: `
      <html>
        <body>
          <header>nav</header>
          <issue-viewer-container>
            <h1>Issue title</h1>
            <p>Reproduction steps below.</p>
          </issue-viewer-container>
          <footer>nope</footer>
        </body>
      </html>`,
    payloadBytes: 100,
    conversionStrategy: 'convertHTMLToMarkdown',
    linkStyle: 'inline',
    durationMs: 5,
  }))
  try {
    const descriptor: BrowserTabAttachmentDescriptor = {
      kind: 'browser-tab',
      tabId: 'tab:7',
      tabIds: ['tab:7'],
      url: 'https://github.com/foo/bar/issues/42',
    }
    const { resolved } = await fetchTabAttachment(descriptor, {
      source: 'user-attached-tab',
      callSource: 'chat',
    })
    assert.match(resolved.contentMarkdown, /Issue title/)
    assert.match(resolved.contentMarkdown, /Reproduction steps below/)
    assert.doesNotMatch(resolved.contentMarkdown, /\bnav\b/)
    assert.doesNotMatch(resolved.contentMarkdown, /nope/)
    assert.deepEqual(resolved.methods, ['github', 'rule:github@v1'])
  } finally {
    setRendererTransport(null)
  }
})

test('Reddit extractor pulls shreddit-comment content', async () => {
  setRendererTransport(async (request) => ({
    ok: true,
    requestId: request.requestId,
    tabId: request.tabId,
    url: 'https://www.reddit.com/r/javascript/comments/abc',
    title: 'JS thread',
    payload: `
      <html>
        <body>
          <shreddit-comment>
            <p>First reply</p>
          </shreddit-comment>
          <shreddit-comment>
            <p>Second reply</p>
          </shreddit-comment>
        </body>
      </html>`,
    payloadBytes: 100,
    conversionStrategy: 'convertHTMLToMarkdown',
    linkStyle: 'inline',
    durationMs: 5,
  }))
  try {
    const descriptor: BrowserTabAttachmentDescriptor = {
      kind: 'browser-tab',
      tabId: 'tab:9',
      tabIds: ['tab:9'],
      url: 'https://www.reddit.com/r/javascript/comments/abc',
    }
    const { resolved } = await fetchTabAttachment(descriptor, {
      source: 'user-attached-tab',
      callSource: 'chat',
    })
    assert.match(resolved.contentMarkdown, /First reply/)
    assert.deepEqual(resolved.methods, ['reddit', 'rule:reddit@v1'])
  } finally {
    setRendererTransport(null)
  }
})

test('Google SERP extractor uses reference linkStyle and matches data-attrid blocks', async () => {
  let captured: ExtractRequest | null = null
  setRendererTransport(async (request) => {
    captured = request
    return {
      ok: true,
      requestId: request.requestId,
      tabId: request.tabId,
      url: 'https://www.google.com/search?q=node',
      title: 'node - Google Search',
      payload: `
        <html>
          <body>
            <div data-attrid="kc:/people/person:knowledge">
              <a href="https://nodejs.org">Node.js</a> is a JavaScript runtime.
            </div>
          </body>
        </html>`,
      payloadBytes: 100,
      conversionStrategy: 'convertHTMLToMarkdown',
      linkStyle: 'reference',
      durationMs: 5,
    }
  })
  try {
    const descriptor: BrowserTabAttachmentDescriptor = {
      kind: 'browser-tab',
      tabId: 'tab:3',
      tabIds: ['tab:3'],
      url: 'https://www.google.com/search?q=node',
    }
    const { resolved } = await fetchTabAttachment(descriptor, {
      source: 'user-attached-tab',
      callSource: 'chat',
    })
    const capturedRequest = captured as ExtractRequest | null
    assert.equal(capturedRequest?.linkStyle, 'reference')
    assert.match(resolved.contentMarkdown, /\[Node\.js\]\[1\]/)
    assert.match(resolved.contentMarkdown, /\[1\]: https:\/\/nodejs\.org/)
    assert.deepEqual(resolved.methods, ['google-serp', 'rule:google-serp@v2'])
  } finally {
    setRendererTransport(null)
  }
})
