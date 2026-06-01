import test from 'node:test'
import assert from 'node:assert/strict'

import {
  __test,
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

test('runRendererExtract returns outerHTML when WebContents resolves', async () => {
  const wc = fakeWebContents([
    { script: 'documentElement.outerHTML', result: '<html><body><p>Hi</p></body></html>' },
  ])
  const req: ExtractRequest = { requestId: 'r1', tabId: 'tab:1' }
  const res = await runRendererExtract(req, () => ({
    webContents: wc,
    state: { url: 'https://x', title: 'Title' },
  }))
  assert.equal(res.ok, true)
  if (!res.ok) return
  assert.match(res.payload, /<p>Hi<\/p>/)
  assert.equal(res.title, 'Title')
  assert.equal(res.url, 'https://x')
})

test('runRendererExtract returns tabClosedDuringFetch when WebContents missing', async () => {
  const req: ExtractRequest = { requestId: 'r2', tabId: 'tab:99' }
  const res = await runRendererExtract(req, () => ({ webContents: null, state: null }))
  assert.equal(res.ok, false)
  if (res.ok) return
  assert.equal(res.code, 'tabClosedDuringFetch')
})

test('runRendererExtract surfaces excessiveHTMLPayload above the cap', async () => {
  const big = '<p>' + 'x'.repeat(6 * 1024 * 1024) + '</p>'
  const wc = fakeWebContents([
    { script: 'documentElement.outerHTML', result: big },
  ])
  const req: ExtractRequest = { requestId: 'r3', tabId: 'tab:1' }
  const res = await runRendererExtract(req, () => ({
    webContents: wc,
    state: { url: 'https://x', title: 'T' },
  }))
  assert.equal(res.ok, false)
  if (res.ok) return
  assert.equal(res.code, 'excessiveHTMLPayload')
})

test('stripBigDataUris removes long base64 image dumps before measuring', () => {
  const big = 'data:image/png;base64,' + 'A'.repeat(400)
  const html = `<img src="${big}"/><img src="https://x/a.png"/>`
  const out = __test.stripBigDataUris(html)
  assert.match(out, /data:stripped/)
  assert.match(out, /https:\/\/x\/a\.png/)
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
      if (code.includes('documentElement.outerHTML')) {
        return '<html><body><p>Ready</p></body></html>' as T
      }
      throw new Error('unmatched: ' + code)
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
})
