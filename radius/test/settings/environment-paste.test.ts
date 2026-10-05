import assert from 'node:assert/strict'
import test from 'node:test'
import {
  MAX_ENVIRONMENT_PASTE_LENGTH, mergeEnvironmentEntries, parseEnvironmentPaste,
} from '../../src/renderer/internal-pages/project-settings/environment-paste.ts'

test('dotenv paste handles comments, exports, CRLF, empty values, quotes and equals signs', () => {
  assert.deepEqual(parseEnvironmentPaste('\uFEFF# Development\r\n\r\nexport API_KEY = secret== # comment\r\nEMPTY=\r\nURL="https://example.test/#part?a=b"\r\nLABEL=\'  spaced # text  \'\r\n'), {
    kind: 'variables', entries: [
      { name: 'API_KEY', value: 'secret==' },
      { name: 'EMPTY', value: '' },
      { name: 'URL', value: 'https://example.test/#part?a=b' },
      { name: 'LABEL', value: '  spaced # text  ' },
    ],
  })
})

test('dotenv paste preserves multiline keys and literal interpolation without executing anything', () => {
  assert.deepEqual(parseEnvironmentPaste('PRIVATE_KEY="first\nsecond=still key # text\nlast" # comment\nESCAPED="first\\nsecond\\r"\nLITERAL=\'first\\n${HOME}\'\nCOMMAND=$(echo hello)\nREFERENCE=${API_KEY}\n'), {
    kind: 'variables', entries: [
      { name: 'PRIVATE_KEY', value: 'first\nsecond=still key # text\nlast' },
      { name: 'ESCAPED', value: 'first\nsecond\r' },
      { name: 'LITERAL', value: 'first\\n${HOME}' },
      { name: 'COMMAND', value: '$(echo hello)' },
      { name: 'REFERENCE', value: '${API_KEY}' },
    ],
  })
  assert.deepEqual(parseEnvironmentPaste('JSON="{\\"enabled\\":true}"'), {
    kind: 'variables', entries: [{ name: 'JSON', value: '{\\"enabled\\":true}' }],
  })
})

test('plain input and single values containing equals are not treated as bulk imports', () => {
  for (const value of ['', 'API_KEY', 'ordinary-secret', 'https://example.test/?a=b', '# comment only']) {
    assert.deepEqual(parseEnvironmentPaste(value), { kind: 'text' })
  }
  assert.deepEqual(parseEnvironmentPaste('TOKEN=literal-value', false), { kind: 'text' })
  assert.deepEqual(parseEnvironmentPaste('API_KEY=secret'), {
    kind: 'variables', entries: [{ name: 'API_KEY', value: 'secret' }],
  })
  assert.equal(parseEnvironmentPaste('ONE=1\nTWO=2', false).kind, 'variables')
})

test('malformed dotenv is rejected atomically with line numbers but no secret values', () => {
  for (const [source, line] of [
    ['GOOD=private-value\nnot an assignment', 2],
    ['GOOD=private-value\n2INVALID=oops', 2],
    ['GOOD=private-value\nUNCLOSED="private-value', 2],
    ['GOOD=private-value\nTRAILING="private-value" garbage', 2],
    ['GOOD=private-value\nNULL=private-value\0', 2],
  ] as const) {
    const result = parseEnvironmentPaste(source)
    assert.equal(result.kind, 'error')
    if (result.kind !== 'error') continue
    assert.match(result.message, new RegExp(`line ${line}`))
    assert.match(result.message, /No variables were added/)
    assert.doesNotMatch(result.message, /private-value|oops|garbage/)
  }
})

test('dotenv import is bounded and duplicate names use the last value', () => {
  assert.equal(parseEnvironmentPaste(`BIG=${'x'.repeat(MAX_ENVIRONMENT_PASTE_LENGTH)}`).kind, 'error')
  assert.equal(parseEnvironmentPaste(Array.from({ length: 1001 }, (_, i) => `KEY_${i}=value`).join('\n')).kind, 'error')
  assert.deepEqual(parseEnvironmentPaste('DUPLICATE=first\nDUPLICATE=last\nOTHER=value'), {
    kind: 'variables', entries: [{ name: 'DUPLICATE', value: 'last' }, { name: 'OTHER', value: 'value' }],
  })
})

test('import merges by name, replaces redacted values and preserves unrelated settings and secret protection', () => {
  const previous = [
    { id: 'keep', name: 'KEEP', value: 'unchanged', secret: false },
    { id: 'token', name: 'TOKEN', value: '', secret: true, redacted: true },
  ]
  let ids = 0
  const merged = mergeEnvironmentEntries(previous, [
    { name: 'TOKEN', value: 'new-secret' }, { name: 'NEW', value: 'new-value' },
    { name: 'NEW', value: 'last-value' },
  ], false, () => `created-${++ids}`)
  assert.deepEqual(merged, [
    previous[0],
    { id: 'token', name: 'TOKEN', value: 'new-secret', secret: true },
    { id: 'created-1', name: 'NEW', value: 'last-value', secret: false },
  ])
  assert.equal(merged[0], previous[0])
  assert.equal(previous[1].redacted, true)
  assert.equal(previous[1].value, '')
  assert.equal(ids, 1)
  assert.equal(mergeEnvironmentEntries(previous, [{ name: 'KEEP', value: 'now-secret' }], true, () => 'unused')[0].secret, true)
})
