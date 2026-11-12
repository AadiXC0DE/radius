import test from 'node:test'
import assert from 'node:assert/strict'

import {
  browserHarnessToolResult,
  redactedBrowserHarnessValue,
  toolText,
} from '../../src/main/lib/browser-use/redaction.ts'
import { withoutShellWindowContents } from '../../src/main/features/browser-harness/operations/shell-window-filter.ts'

const TAB = { id: 7, webContentsId: 7, targetId: 'wc:7', browserTabId: '7', url: 'https://shop.test/s?q=tv', title: 'TVs' }

function textPart(value: string) {
  return { value, start: 0, end: value.length, length: value.length, truncated: false }
}

function textAssertion(ok: boolean, overrides: Record<string, unknown> = {}) {
  return {
    ok,
    matcher: 'toContainText',
    target: 'ref "e9"',
    expected: 'Sony 55',
    actual: 'Sony 55 inch TV',
    textComparison: {
      source: 'innerText',
      normalization: 'whitespace',
      actual: textPart('Sony 55 inch TV'),
      rawActual: textPart('Sony 55\ninch TV'),
      expected: textPart('Sony 55'),
    },
    ...overrides,
  }
}

type Redacted = Record<string, any>

test('tool text is compact JSON with no indentation', () => {
  const text = toolText({ ok: true, result: { a: 1, b: [1, 2] } })
  assert.equal(text, '{"ok":true,"result":{"a":1,"b":[1,2]}}')
})

test('a passing assertion drops its textComparison; actual and expected stay', () => {
  const [assertion] = redactedBrowserHarnessValue([textAssertion(true)]) as Redacted[]
  assert.equal(assertion.textComparison, undefined)
  assert.equal(assertion.actual, 'Sony 55 inch TV')
  assert.equal(assertion.expected, 'Sony 55')
})

test('a passing assertion still says when its text was truncated', () => {
  const comparison = { ...textAssertion(true).textComparison, actual: { ...textPart('Sony 55 inch TV'), truncated: true } }
  const [assertion] = redactedBrowserHarnessValue([textAssertion(true, { textComparison: comparison })]) as Redacted[]
  assert.deepEqual(assertion.textComparison, { truncated: true })
})

test('a failing assertion keeps what explains the mismatch, once', () => {
  const [assertion] = redactedBrowserHarnessValue([textAssertion(false, { expected: 'Samsung' })]) as Redacted[]
  assert.deepEqual(assertion.textComparison, {
    source: 'innerText',
    normalization: 'whitespace',
    rawActual: 'Sony 55\ninch TV',
    normalizedExpected: 'Sony 55',
  })
})

test('ledger assertions identical to the ones the cell returned are not repeated', () => {
  const assertions = [textAssertion(true), { ok: true, matcher: 'toHaveURL', target: 'page', expected: '/q=tv/', actual: TAB.url }]
  const value = redactedBrowserHarnessValue({
    ok: true,
    result: { claim: 'filtered', ok: true, assertions },
    tab: TAB,
    verificationLedger: [{ claim: 'filtered', ok: true, decisive: true, assertions }],
  }) as Redacted
  assert.equal(value.result.assertions.length, 2)
  assert.equal(value.verificationLedger[0].assertions, '[the same 2 assertion(s) as in result]')
  assert.equal(value.verificationLedger[0].claim, 'filtered')
})

test('ledger assertions the cell did not return are kept in full', () => {
  const value = redactedBrowserHarnessValue({
    ok: true,
    result: 'done',
    verificationLedger: [{ claim: 'filtered', ok: false, assertions: [textAssertion(false)] }],
  }) as Redacted
  assert.equal(value.verificationLedger[0].assertions.length, 1)
  assert.equal(value.verificationLedger[0].assertions[0].actual, 'Sony 55 inch TV')
})

test('observed keeps every filter label and URL param in a tighter shape', () => {
  const value = redactedBrowserHarnessValue({
    ok: true,
    tab: TAB,
    observed: {
      url: TAB.url,
      title: TAB.title,
      appliedFilters: [{ kind: 'checked', label: '55 inch' }, { kind: 'chip', label: 'Sony' }],
      availableFilters: [{ kind: 'facet', label: 'Brand' }, { kind: 'facet', label: 'Price' }, { kind: 'option', label: 'OLED' }],
      urlParams: [{ key: 'q', value: 'tv' }],
      resultCount: 12,
    },
  }) as Redacted
  assert.deepEqual(value.observed, {
    appliedFilters: { checked: ['55 inch'], chip: ['Sony'] },
    availableFilters: { facet: ['Brand', 'Price'], option: ['OLED'] },
    urlParams: ['q=tv'],
    resultCount: 12,
  })
})

test('observed keeps url and title when they differ from the tab', () => {
  const value = redactedBrowserHarnessValue({
    ok: true,
    tab: TAB,
    observed: { url: 'https://shop.test/other', title: 'Other', appliedFilters: [] },
  }) as Redacted
  assert.equal(value.observed.url, 'https://shop.test/other')
  assert.equal(value.observed.title, 'Other')
})

test('action trace drops the timestamp, the repeated page identity and the CSS path of a successful action', () => {
  const action = { action: 'CLICK', ok: true, startedAtMs: 1794446566722, elapsedMs: 40, target: 'ref "e21"', elementHtml: '<button>', node_id: 'css:html > body > button', url: TAB.url, title: TAB.title }
  const value = redactedBrowserHarnessValue({ ok: true, tab: TAB, actionTrace: [action] }) as Redacted
  assert.deepEqual(value.actionTrace[0], { action: 'CLICK', ok: true, elapsedMs: 40, target: 'ref "e21"', elementHtml: '<button>' })
})

test('action trace keeps the CSS path of a failed action and a url that differs from the tab', () => {
  const action = { action: 'CLICK', ok: false, target: 'ref "e21"', node_id: 'css:html > body > button', url: 'https://shop.test/before', title: TAB.title }
  const value = redactedBrowserHarnessValue({ ok: true, tab: TAB, actionTrace: [action] }) as Redacted
  assert.equal(value.actionTrace[0].node_id, 'css:html > body > button')
  assert.equal(value.actionTrace[0].url, 'https://shop.test/before')
  assert.equal(value.actionTrace[0].title, undefined)
})

test('details are untouched by all of the above', () => {
  const input = { ok: true, tab: TAB, observed: { url: TAB.url, appliedFilters: [{ kind: 'chip', label: 'Sony' }] }, verificationLedger: [{ claim: 'c', ok: true, assertions: [textAssertion(true)] }] }
  const result = browserHarnessToolResult(input)
  assert.equal(result.details, input)
  assert.equal((result.details as typeof input).verificationLedger[0]?.assertions[0]?.textComparison.source, 'innerText')
})

test('shell windows are removed from the target list by id; popups and tabs stay', () => {
  const candidates = [{ id: 1 }, { id: 2 }, { id: 3 }]
  assert.deepEqual(withoutShellWindowContents(candidates, new Set([1])), [{ id: 2 }, { id: 3 }])
  assert.equal(withoutShellWindowContents(candidates, new Set()), candidates)
})
