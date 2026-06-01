// Sanity coverage for the replay fingerprint canonicalizers. The
// fingerprint must be:
//   1. stable across runs that differ only in volatile fields
//      (cwd, run-id, timestamps),
//   2. distinct when the actual prompt or model changes.
//
// We don't assert on the exact hash values — only on equality
// relationships — so the regex-driven scrubbers can be tweaked
// without rewriting these tests every time.

import test, { describe } from 'node:test'
import assert from 'node:assert/strict'

import {
  classifyEndpoint,
  fingerprintRequest,
} from '../../src/main/lib/replay/replay-fingerprint.ts'

function asBuf(body: unknown): Buffer {
  return Buffer.from(JSON.stringify(body))
}

describe('replay-fingerprint: classifyEndpoint', () => {
  test('routes openai responses paths', () => {
    const c = classifyEndpoint('/openai/v1/responses')
    assert.equal(c.provider, 'openai')
    assert.equal(c.kind, 'openai-responses')
    assert.equal(c.endpoint, '/v1/responses')
  })

  test('routes openai chat completions', () => {
    const c = classifyEndpoint('/openai/v1/chat/completions')
    assert.equal(c.provider, 'openai')
    assert.equal(c.kind, 'openai-chat-completions')
    assert.equal(c.endpoint, '/v1/chat/completions')
  })

  test('routes anthropic messages', () => {
    const c = classifyEndpoint('/anthropic/v1/messages')
    assert.equal(c.provider, 'anthropic')
    assert.equal(c.kind, 'anthropic-messages')
  })

  test('routes anthropic count tokens', () => {
    const c = classifyEndpoint('/anthropic/v1/messages/count_tokens')
    assert.equal(c.provider, 'anthropic')
    assert.equal(c.kind, 'anthropic-count-tokens')
  })

  test('returns unknown for unrouted paths', () => {
    const c = classifyEndpoint('/google/v1/anything')
    assert.equal(c.provider, null)
    assert.equal(c.kind, 'unknown')
  })
})

describe('replay-fingerprint: stability', () => {
  test('same prompt same model -> same fingerprint', () => {
    const a = fingerprintRequest('anthropic-messages', asBuf({
      model: 'claude-opus-4-7',
      messages: [{ role: 'user', content: 'hi' }],
      max_tokens: 1024,
    }))
    const b = fingerprintRequest('anthropic-messages', asBuf({
      model: 'claude-opus-4-7',
      messages: [{ role: 'user', content: 'hi' }],
      max_tokens: 1024,
    }))
    assert.equal(a, b)
  })

  test('different model -> different fingerprint', () => {
    const a = fingerprintRequest('anthropic-messages', asBuf({
      model: 'claude-opus-4-7',
      messages: [{ role: 'user', content: 'hi' }],
    }))
    const b = fingerprintRequest('anthropic-messages', asBuf({
      model: 'claude-sonnet-4-6',
      messages: [{ role: 'user', content: 'hi' }],
    }))
    assert.notEqual(a, b)
  })

  test('different prompt -> different fingerprint', () => {
    const a = fingerprintRequest('openai-chat-completions', asBuf({
      model: 'gpt-5',
      messages: [{ role: 'user', content: 'hello' }],
    }))
    const b = fingerprintRequest('openai-chat-completions', asBuf({
      model: 'gpt-5',
      messages: [{ role: 'user', content: 'goodbye' }],
    }))
    assert.notEqual(a, b)
  })

  test('cwd in user message is scrubbed', () => {
    const a = fingerprintRequest('anthropic-messages', asBuf({
      model: 'claude-opus-4-7',
      messages: [{ role: 'user', content: 'cwd: /Users/alice/projects/foo' }],
    }))
    const b = fingerprintRequest('anthropic-messages', asBuf({
      model: 'claude-opus-4-7',
      messages: [{ role: 'user', content: 'cwd: /Users/bob/projects/foo' }],
    }))
    assert.equal(a, b, 'cwd path differences should not change fingerprint')
  })

  test('run id is scrubbed', () => {
    const a = fingerprintRequest('anthropic-messages', asBuf({
      model: 'claude-opus-4-7',
      system: 'run-12345678-1234-1234-1234-123456789012',
      messages: [{ role: 'user', content: 'hi' }],
    }))
    const b = fingerprintRequest('anthropic-messages', asBuf({
      model: 'claude-opus-4-7',
      system: 'run-87654321-4321-4321-4321-210987654321',
      messages: [{ role: 'user', content: 'hi' }],
    }))
    assert.equal(a, b)
  })

  test('keys are sorted before hashing (key order does not matter)', () => {
    const a = fingerprintRequest('openai-chat-completions', asBuf({
      model: 'gpt-5',
      messages: [{ role: 'user', content: 'hi' }],
    }))
    const b = fingerprintRequest('openai-chat-completions', asBuf({
      messages: [{ role: 'user', content: 'hi' }],
      model: 'gpt-5',
    }))
    assert.equal(a, b)
  })
})
