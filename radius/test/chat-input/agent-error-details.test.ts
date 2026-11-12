import assert from 'node:assert/strict'
import test from 'node:test'
import * as errorModule from '../../../packages/chat-core/src/agent-error.ts'

const { getAgentErrorDetails } = ('default' in errorModule ? errorModule.default : errorModule) as typeof errorModule
const message = 'Exceeded maximum number of images (50) allowed in the request.'
const body = JSON.stringify({ error: { message, type: 'invalid_request_error', code: null, param: 'input' } })

test('extracts the actual Codex JSON failure from an Error', () => {
  assert.deepEqual(getAgentErrorDetails(new Error(body)), {
    message, type: 'invalid_request_error', code: undefined,
  })
})

test('extracts errors behind Claude and HTTP prefixes without exposing the rest of the response', () => {
  for (const prefix of ['API Error: 400 ', 'HTTP 400: ', 'Provider request failed: 400 ']) {
    assert.equal(getAgentErrorDetails(prefix + body).message, message)
  }
  assert.deepEqual(getAgentErrorDetails({ error: { message: 'Model not found', code: 'model_not_found' } }), {
    message: 'Model not found', type: undefined, code: 'model_not_found',
  })
})

test('preserves plain, multiline, malformed JSON, and long errors from any agent', () => {
  for (const text of [
    'spawn /missing/codex ENOENT',
    'Cursor Agent exited with code 1',
    'OpenCode provider authentication failed',
    'Provider request failed:\ninvalid image_url',
    'API Error: {malformed}',
    'The settings update failed: permission denied',
    'x'.repeat(900),
  ]) assert.equal(getAgentErrorDetails(text).message, text)
})

test('retains native error type and numeric RPC code', () => {
  const error = Object.assign(new TypeError('Invalid transport state'), { code: -32603 })
  assert.deepEqual(getAgentErrorDetails(error), {
    message: 'Invalid transport state', type: 'TypeError', code: '-32603',
  })
})

test('prefers the actual message over a sibling error label', () => {
  assert.equal(getAgentErrorDetails({ error: 'invalid_request', message: 'Model not found' }).message, 'Model not found')
})

test('only falls back when no useful error text exists and bounds cyclic envelopes', () => {
  const cyclic: Record<string, unknown> = {}
  cyclic.error = cyclic
  for (const value of [undefined, null, '', '  ', {}, cyclic]) {
    assert.equal(getAgentErrorDetails(value).message, null)
  }
  const text = 'Failed with response {"request_id":"abc"}'
  assert.equal(getAgentErrorDetails(text).message, text)
})
