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
