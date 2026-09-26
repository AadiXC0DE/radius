import test from 'node:test'
import assert from 'node:assert/strict'

import { normalizeQueryInput } from '../../src/main/features/browser-harness/user-runtime/facades/query.ts'
import { parseBrowserSearchPageInput } from '../../src/main/features/browser-harness/operations/browser-harness-inputs.ts'

test('a RegExp first argument becomes a regex pattern with Playwright-style options folded in', () => {
  const parsed = parseBrowserSearchPageInput(normalizeQueryInput(/wind|radar/i, { maxResults: 50 }))
  assert.equal(parsed.pattern, 'wind|radar')
  assert.equal(parsed.regex, true)
  assert.equal(parsed.caseSensitive, false)
  assert.equal(parsed.maxResults, 50)
})

test('a case-sensitive RegExp keeps case sensitivity', () => {
  const parsed = parseBrowserSearchPageInput(normalizeQueryInput(/Large/))
  assert.equal(parsed.caseSensitive, true)
})

test('a string first argument with options still parses', () => {
  const parsed = parseBrowserSearchPageInput(normalizeQueryInput('economy', { maxResults: 5 }))
  assert.equal(parsed.pattern, 'economy')
  assert.equal(parsed.regex, false)
  assert.equal(parsed.maxResults, 5)
})

test('an object input passes through unchanged', () => {
  const parsed = parseBrowserSearchPageInput(normalizeQueryInput({ pattern: 'baggage', regex: true }))
  assert.equal(parsed.pattern, 'baggage')
  assert.equal(parsed.regex, true)
})

test('a RegExp created in another realm (the browser_run sandbox) is still recognized', async () => {
  const vm = await import('node:vm')
  const foreign = vm.runInNewContext('/wind|radar/i')
  const parsed = parseBrowserSearchPageInput(normalizeQueryInput(foreign, { maxResults: 3 }))
  assert.equal(parsed.pattern, 'wind|radar')
  assert.equal(parsed.regex, true)
  assert.equal(parsed.maxResults, 3)
})
