import test from 'node:test'
import assert from 'node:assert/strict'

import { textFromToolResult } from '../../src/main/lib/browser-use/definitions.ts'
import {
  browserHarnessToolResult,
  redactedBrowserHarnessValue,
  toolText,
} from '../../src/main/lib/browser-use/redaction.ts'

const DATA_FAVICON = `data:image/png;base64,${'A'.repeat(4000)}`
const HTTP_FAVICON = 'https://www.example.com/favicon.ico'

function tab(favicon: string) {
  return {
    id: 7,
    webContentsId: 7,
    targetId: 'wc:7',
    browserTabId: '7',
    url: 'https://www.example.com/',
    title: 'Example',
    favicon,
  }
}

function browserRunResult(favicon: string) {
  return {
    ok: true,
    result: 'cell output',
    tab: tab(favicon),
    targetDelta: { opened: [tab(favicon)], closed: [], changed: [] },
    observation: { tab: tab(favicon), url: 'https://www.example.com/', title: 'Example' },
  }
}

test('model-visible text drops tab favicons, data: and http(s) alike', () => {
  for (const favicon of [DATA_FAVICON, HTTP_FAVICON]) {
    const text = browserHarnessToolResult(browserRunResult(favicon)).content[0]?.text ?? ''
    assert.doesNotMatch(text, /favicon/)
    assert.match(text, /"targetId":"wc:7"/)
    assert.match(text, /"title":"Example"/)
  }
})

test('details keep the favicon for the chat UI', () => {
  const result = browserHarnessToolResult(browserRunResult(DATA_FAVICON))
  const details = result.details as ReturnType<typeof browserRunResult>
  assert.equal(details.tab.favicon, DATA_FAVICON)
  assert.equal(details.targetDelta.opened[0]?.favicon, DATA_FAVICON)
})

test('browser_tabs entries lose their favicons in model text', () => {
  const text = toolText({ ok: true, tabs: [{ tabId: 'a', browserTabId: '3', url: 'https://a.test/', title: 'A', favicon: DATA_FAVICON }] })
  assert.doesNotMatch(text, /favicon/)
  assert.match(text, /https:\/\/a\.test\//)
})

test('fallback text built from details is redacted the same way', () => {
  // textFromToolResult falls back to toolText(details) when a result has no
  // text content; the claude-code bridge uses the same fallback.
  const text = textFromToolResult({ content: [], details: browserRunResult(DATA_FAVICON) })
  assert.doesNotMatch(text, /favicon/)
  assert.match(text, /cell output/)
})

test('a favicon value returned by the cell itself is left alone', () => {
  const value = redactedBrowserHarnessValue({
    ok: true,
    result: { favicon: HTTP_FAVICON, links: [{ rel: 'icon', favicon: HTTP_FAVICON }] },
    tab: tab(HTTP_FAVICON),
  }) as { result: { favicon?: string; links: Array<{ favicon?: string }> }; tab: { favicon?: string } }
  assert.equal(value.result.favicon, HTTP_FAVICON)
  assert.equal(value.result.links[0]?.favicon, HTTP_FAVICON)
  assert.equal(value.tab.favicon, undefined)
})

test('model-visible tab records keep targetId and drop the ids that restate it', () => {
  const text = browserHarnessToolResult(browserRunResult(HTTP_FAVICON)).content[0]?.text ?? ''
  assert.match(text, /"targetId":"wc:7"/)
  assert.doesNotMatch(text, /"id":7|webContentsId|browserTabId|tabId/)
  const details = browserHarnessToolResult(browserRunResult(HTTP_FAVICON)).details as ReturnType<typeof browserRunResult>
  assert.equal(details.tab.webContentsId, 7)
  assert.equal(details.tab.browserTabId, '7')
})

test('a null alias goes; an alias naming a different tab stays visible', () => {
  assert.deepEqual(
    redactedBrowserHarnessValue({ id: 9, webContentsId: 9, targetWebContentsId: 9, targetId: 'wc:9', browserTabId: null, url: 'https://a.test/' }),
    { targetId: 'wc:9', url: 'https://a.test/' },
  )
  assert.deepEqual(
    redactedBrowserHarnessValue({ id: 9, webContentsId: 9, targetId: 'wc:9', browserTabId: '7' }),
    { targetId: 'wc:9', browserTabId: '7' },
  )
})

test('records without a numeric targetId keep whatever id they have', () => {
  const row = { tabId: 'tab_abc', browserTabId: '3', url: 'https://a.test/', title: 'A' }
  assert.deepEqual(redactedBrowserHarnessValue(row), row)
  const unbound = { tabId: '3', browserTabId: '3', targetId: null, targetWebContentsId: null }
  assert.deepEqual(redactedBrowserHarnessValue(unbound), unbound)
  // A cell's own return value is not a tab record.
  assert.deepEqual(redactedBrowserHarnessValue({ id: 12, name: 'row' }), { id: 12, name: 'row' })
})
