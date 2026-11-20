import test from 'node:test'
import assert from 'node:assert/strict'

import {
  runRendererExtract,
  type WebContentsLike,
} from '../../../src/renderer/features/content-fetch/webview-html-fetcher.ts'
import type { ExtractRequest } from '../../../src/shared/content-fetch/tab-attachment-contracts.ts'

function fakeWebContents(answers: { script: RegExp | string; result: unknown }[]): WebContentsLike {
  return {
    executeJavaScript: async <T = unknown>(code: string): Promise<T> => {
      for (const answer of answers) {
        const match = answer.script instanceof RegExp ? answer.script.test(code) : code.includes(answer.script)
        if (match) return answer.result as T
      }
      throw new Error('unmatched executeJavaScript: ' + code.slice(0, 80))
    },
  }
}

function pageRead(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: 1,
    url: 'https://x/article',
    title: 'From the page',
    readyState: 'complete',
    markdown: '# Heading\n\nBody text',
    truncated: false,
    matchedSelector: 'main',
    fingerprint: '18:abc',
    ...overrides,
  }
}

test('runRendererExtract returns tabClosedDuringFetch when WebContents missing', async () => {
  const req: ExtractRequest = { requestId: 'r2', tabId: 'tab:99' }
  const res = await runRendererExtract(req, () => ({ webContents: null, state: null }))
  assert.equal(res.ok, false)
  if (res.ok) return
  assert.equal(res.code, 'tabClosedDuringFetch')
})

test('runRendererExtract integrationScript path returns its parsed result', async () => {
  const integrationResult = { hasTranscript: true, transcript: 'hello' }
  const wc = fakeWebContents([
    { script: 'integrationScript-marker', result: integrationResult },
  ])
  const req: ExtractRequest = {
    requestId: 'r4',
    tabId: 'tab:1',
    integrationScript: '/* integrationScript-marker */ ({hasTranscript:true})',
    conversionStrategy: 'json',
  }
  const res = await runRendererExtract(req, () => ({
    webContents: wc,
    state: { url: 'https://x', title: 'T' },
  }))
  assert.equal(res.ok, true)
  if (!res.ok) return
  assert.equal(res.conversionStrategy, 'json')
  assert.deepEqual(res.integrationResult, integrationResult)
  assert.equal(res.payload, JSON.stringify(integrationResult))
})

test('runRendererExtract waits for an isReadyXPath before returning', async () => {
  let polls = 0
  const wc: WebContentsLike = {
    executeJavaScript: async <T = unknown>(code: string): Promise<T> => {
      if (code.includes('XPathResult.BOOLEAN_TYPE')) {
        polls += 1
        return (polls >= 3) as T
      }
      return pageRead({ url: 'https://x', markdown: 'Ready' }) as T
    },
  }
  const req: ExtractRequest = {
    requestId: 'r5',
    tabId: 'tab:1',
    isReadyXPath: '//*[@id="ready"]',
    timeoutMs: 5000,
  }
  const res = await runRendererExtract(req, () => ({
    webContents: wc,
    state: { url: 'https://x', title: 'T' },
  }))
  assert.equal(res.ok, true)
  assert.ok(polls >= 3)
  if (res.ok) assert.equal(res.payload, 'Ready')
})

test('a read returns the markdown the page produced, under the page\'s own URL', async () => {
  const scripts: string[] = []
  const wc: WebContentsLike = {
    executeJavaScript: async <T = unknown>(code: string): Promise<T> => {
      scripts.push(code)
      return pageRead() as T
    },
  }
  const req: ExtractRequest = {
    requestId: 'm1',
    tabId: 'tab:1',
    contentSelectors: ['[data-card]'],
    landmarkSelectors: ['main'],
    maxMarkdownChars: 1234,
    linkStyle: 'reference',
  }
  const res = await runRendererExtract(req, () => ({
    webContents: wc,
    state: { url: 'https://x/before-navigation', title: 'Tab title' },
  }))

  assert.equal(res.ok, true)
  if (!res.ok) return
  assert.equal(res.payloadKind, 'markdown')
  assert.equal(res.payload, '# Heading\n\nBody text')
  assert.equal(res.url, 'https://x/article')
  assert.equal(res.title, 'From the page')
  assert.equal(res.fingerprint, '18:abc')
  assert.equal(res.readyState, 'complete')
  assert.equal(res.truncated, false)
  assert.equal(res.matchedSelector, 'main')
  assert.equal(scripts.length, 1)
  assert.ok(!scripts[0].includes('outerHTML'), 'the page is not serialised')
  assert.ok(scripts[0].includes('"selectors":["[data-card]"]'))
  assert.ok(scripts[0].includes('"landmarkSelectors":["main"]'))
  assert.ok(scripts[0].includes('"maxChars":1234'))
  assert.ok(scripts[0].includes('"linkStyle":"reference"'))
})

test('a read waits for a new tab to leave its initial empty document', async () => {
  let calls = 0
  const wc: WebContentsLike = {
    executeJavaScript: async <T = unknown>(): Promise<T> => {
      calls += 1
      return (calls < 3
        ? pageRead({ url: 'about:blank', markdown: '', title: '' })
        : pageRead()) as T
    },
  }
  const res = await runRendererExtract({ requestId: 'm2', tabId: 'tab:1' }, () => ({
    webContents: wc,
    state: { url: 'https://x/article', title: 'Tab title' },
  }))

  assert.equal(res.ok, true)
  if (!res.ok) return
  assert.equal(calls, 3)
  assert.equal(res.url, 'https://x/article')
  assert.equal(res.payload, '# Heading\n\nBody text')
})

test('a read gives up on a tab that never loads its page', async () => {
  const wc: WebContentsLike = {
    executeJavaScript: async <T = unknown>(): Promise<T> => (
      pageRead({ url: 'about:blank', markdown: '' }) as T
    ),
  }
  const res = await runRendererExtract({ requestId: 'm3', tabId: 'tab:1', timeoutMs: 400 }, () => ({
    webContents: wc,
    state: { url: 'https://x/article', title: 'Tab title' },
  }))

  assert.equal(res.ok, false)
  if (res.ok) return
  assert.equal(res.code, 'invalidResponseData')
})

test('a read of a page that is not a web page does not wait', async () => {
  let calls = 0
  const wc: WebContentsLike = {
    executeJavaScript: async <T = unknown>(): Promise<T> => {
      calls += 1
      return pageRead({ url: 'radius://settings/' }) as T
    },
  }
  const res = await runRendererExtract({ requestId: 'm4', tabId: 'tab:1' }, () => ({
    webContents: wc,
    state: { url: 'radius://settings/', title: 'Settings' },
  }))

  assert.equal(res.ok, true)
  assert.equal(calls, 1)
})

test('a read rejects a result that is not the reader\'s', async () => {
  const wc = fakeWebContents([{ script: /./, result: '<html></html>' }])
  const res = await runRendererExtract({ requestId: 'm5', tabId: 'tab:1' }, () => ({
    webContents: wc,
    state: { url: 'https://x', title: 'T' },
  }))

  assert.equal(res.ok, false)
  if (res.ok) return
  assert.equal(res.code, 'invalidResponseData')
})

test('fingerprint mode returns the fingerprint and no page content', async () => {
  const scripts: string[] = []
  const wc: WebContentsLike = {
    executeJavaScript: async <T = unknown>(code: string): Promise<T> => {
      scripts.push(code)
      return { version: 1, url: 'https://x/article', readyState: 'complete', fingerprint: '18:abc' } as T
    },
  }
  const res = await runRendererExtract({
    requestId: 'f1',
    tabId: 'tab:1',
    mode: 'fingerprint',
    contentSelectors: ['[data-card]'],
    landmarkSelectors: ['main'],
    linkStyle: 'reference',
    // A fingerprint probe must not run a rule's page script.
    preInjectionJS: 'document.querySelector("button").click()',
  }, () => ({
    webContents: wc,
    state: { url: 'https://x/article', title: 'Tab title' },
  }))

  assert.equal(res.ok, true)
  if (!res.ok) return
  assert.equal(res.payloadKind, 'fingerprint')
  assert.equal(res.payload, '')
  assert.equal(res.fingerprint, '18:abc')
  assert.equal(res.url, 'https://x/article')
  assert.equal(scripts.length, 1)
  assert.ok(!scripts[0].includes('click()'))
  // The probe is the same read as the one it is compared with, minus the reply.
  assert.ok(scripts[0].includes('"fingerprintOnly":true'))
  assert.ok(scripts[0].includes('"selectors":["[data-card]"]'))
  assert.ok(scripts[0].includes('"landmarkSelectors":["main"]'))
  assert.ok(scripts[0].includes('"linkStyle":"reference"'))
  assert.ok(scripts[0].includes('"waitForDomMs":0'))
})
