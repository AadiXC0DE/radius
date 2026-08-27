import assert from 'node:assert/strict'
import test from 'node:test'

import {
  redactHarnessLogDetails,
  redactHarnessLogText,
} from '../../src/main/lib/agent-runtime/harness-debug-log.ts'

test('harness log redaction recursively removes secrets while preserving source categories', () => {
  const details = redactHarnessLogDetails({
    credentialSource: 'codex-api-key',
    credentialType: 'api-key',
    apiKey: 'sk-super-secret-value',
    nested: {
      authorization: 'Bearer token-value',
      cookie: 'session=secret',
      password: 'hunter2',
      url: 'https://user:password@example.test/v1/models?api_key=secret#fragment',
    },
    processEnvironment: {
      OPENAI_API_KEY: 'sk-environment-secret',
      PATH: '/usr/bin',
      EMPTY: undefined,
    },
  })

  assert.equal(details.credentialSource, 'codex-api-key')
  assert.equal(details.credentialType, 'api-key')
  assert.equal(details.apiKey, '[redacted]')
  assert.deepEqual(details.nested, {
    authorization: '[redacted]',
    cookie: '[redacted]',
    password: '[redacted]',
    url: 'https://example.test/v1/models',
  })
  assert.deepEqual(details.processEnvironment, {
    OPENAI_API_KEY: true,
    PATH: true,
    EMPTY: false,
  })
})

test('harness log text redacts bearer tokens, key-shaped values, assignments, and URL secrets', () => {
  const redacted = redactHarnessLogText([
    'Authorization: Bearer bearer-value',
    'OPENAI_API_KEY=sk-assignment-secret',
    'api_key=lowercase-secret',
    'raw sk-direct-secret-value',
    'https://user:password@example.test/path?token=secret#fragment',
  ].join(' '))

  assert.doesNotMatch(redacted, /bearer-value|assignment-secret|lowercase-secret|direct-secret|password|token=secret/)
  assert.match(redacted, /Bearer \[redacted\]/)
  assert.match(redacted, /OPENAI_API_KEY=\[redacted\]/)
  assert.match(redacted, /https:\/\/example\.test\/path/)
})
