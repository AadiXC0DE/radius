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

test('the action trace is judge evidence and never reaches the model', () => {
  const action = { action: 'CLICK', ok: false, startedAtMs: 1794446566722, elapsedMs: 40, target: 'ref "e21"', elementHtml: '<button>', node_id: 'css:html > body > button', url: TAB.url, title: TAB.title }
  const value = redactedBrowserHarnessValue({ ok: true, tab: TAB, actionTrace: [action], actionTraceDropped: 2 }) as Record<string, unknown>
  assert.deepEqual(Object.keys(value), ['ok', 'tab'])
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

const AFTER_TAB = { targetId: 'wc:7', url: 'https://shop.test/list', title: 'List' }

function afterAction(ax: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return { observedAt: '2026-11-12T08:42:00.785Z', url: AFTER_TAB.url, title: AFTER_TAB.title, controls: [], ax: { truncated: false, budgetExceeded: false, ...ax }, note: 'n', ...extra }
}

test('afterAction with a tree leaves no JSON field and prints the tree under a page-after label', () => {
  const diff = '- [changes since the previous snapshot: +1 -0 lines; unchanged ancestors shown for context; tab.ax.get({ mode: "full" }) re-reads the whole tree]\n  - main [ref=e1]:\n+   - button "Apply" [ref=e9]'
  const text = toolText({ ok: true, result: null, tab: AFTER_TAB, afterAction: afterAction({ text: diff, mode: 'diff', changed: 1 }) })
  assert.doesNotMatch(text, /afterAction|observedAt|rendered below|omitted|changes since the previous snapshot/)
  assert.match(text, /Page after this cell: changes since your last snapshot \(\+ added, - removed\) \(act on refs with tab\.ax\.click\("eN"\) etc\.\):\n {2}- main \[ref=e1\]:\n\+ {3}- button "Apply" \[ref=e9\]$/)

  const full = toolText({ ok: true, tab: AFTER_TAB, afterAction: afterAction({ text: '- main [ref=e1]\n- [truncated: 3 more lines; call tab.ax.get({ maxChars: 12000 })]', mode: 'full', changed: null, truncated: true }) })
  assert.doesNotMatch(full, /afterAction|axTruncated/)
  assert.match(full, /Page after this cell: accessibility tree \(act on refs[^\n]*\n- main \[ref=e1\]\n- \[truncated: 3 more lines/)
})

test('an unchanged page is one short field with no tree block', () => {
  const value = { ok: true, tab: AFTER_TAB, afterAction: afterAction({ text: '- [no accessibility-tree changes since the previous snapshot; call tab.ax.get({ mode: "full" }) to re-read it]', mode: 'diff', changed: 0 }) }
  assert.equal(toolText(value), '{"ok":true,"tab":{"targetId":"wc:7","url":"https://shop.test/list","title":"List"},"afterAction":{"changes":"none since your last snapshot"}}')
})

test('afterAction keeps a url or title the tab does not show, and the pending notice', () => {
  const moved = redactedBrowserHarnessValue({ ok: true, tab: AFTER_TAB, afterAction: afterAction({ text: '- main [ref=e1]', mode: 'full', changed: null }, { url: 'https://shop.test/cart' }) }) as Record<string, unknown>
  assert.deepEqual(moved.afterAction, { url: 'https://shop.test/cart' })
  const pending = redactedBrowserHarnessValue({ ok: true, tab: AFTER_TAB, afterAction: { observedAt: 'x', url: AFTER_TAB.url, title: AFTER_TAB.title, pending: 'still rendering' } }) as Record<string, unknown>
  assert.deepEqual(pending.afterAction, { pending: 'still rendering' })
})

test('details keep the whole afterAction observation', () => {
  const value = { ok: true, tab: AFTER_TAB, afterAction: afterAction({ text: '- main [ref=e1]', mode: 'full', changed: null }) }
  assert.equal(browserHarnessToolResult(value).details, value)
})
