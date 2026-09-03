import assert from 'node:assert/strict'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

import { normalizeBrowserRunErrorMessage } from '../../src/main/features/browser-harness/user-runtime/run-error-message.ts'

test('browser_run error messages survive errors thrown from the cell vm realm', () => {
  const foreignError = runInNewContext('new ReferenceError("document is not defined")')
  assert.equal(foreignError instanceof Error, false)
  assert.equal(normalizeBrowserRunErrorMessage(foreignError), 'document is not defined')
  const foreignNamed = runInNewContext('Object.assign(new Error(""), { name: "LeaseError" })')
  assert.equal(normalizeBrowserRunErrorMessage(foreignNamed), 'LeaseError thrown with no message')
})

test('browser_run error messages keep the existing fallbacks for plain values', () => {
  assert.equal(normalizeBrowserRunErrorMessage(new Error('boom')), 'boom')
  assert.equal(normalizeBrowserRunErrorMessage('  spaced  '), 'spaced')
  assert.equal(normalizeBrowserRunErrorMessage({ code: 7 }), 'browser_run cell threw a non-error value: {"code":7}')
  assert.equal(normalizeBrowserRunErrorMessage({}), 'browser_run cell threw a non-error value of type object')
})

test('browser_run error messages survive thrown objects whose accessors throw', () => {
  const hostile = runInNewContext('({ get message() { throw new Error("nope") }, get name() { throw new Error("nope") } })')
  assert.equal(normalizeBrowserRunErrorMessage(hostile), 'browser_run cell threw a non-error value of type object')
})
