import test from 'node:test'
import assert from 'node:assert/strict'

import { parseSolDeclaredChatDefaults } from '../../src/main/features/settings/sol-settings-toml.ts'

test('parses declared chat defaults from the [chat] section', () => {
  assert.deepEqual(
    parseSolDeclaredChatDefaults([
      '# Sol settings',
      '[chat]',
      'default_model = "claude-code/fable-5"',
      'intelligence = "xhigh"  # trailing comment',
      'speed = "fast"',
    ].join('\n')),
    { model: 'claude-code/fable-5', intelligenceLevel: 'xhigh', speed: 'fast' },
  )
})

test('accepts key aliases and unquoted values', () => {
  assert.deepEqual(
    parseSolDeclaredChatDefaults([
      '[chat]',
      'model = claude-code/opus-4-8',
      'intelligence_level = high',
    ].join('\n')),
    { model: 'claude-code/opus-4-8', intelligenceLevel: 'high' },
  )
})

test('ignores unknown sections and keys instead of failing', () => {
  assert.deepEqual(
    parseSolDeclaredChatDefaults([
      '[appearance]',
      'theme = "dark"',
      '[chat]',
      'default_model = "claude-code/sonnet-5"',
      'unknown_key = "ignored"',
      '[other]',
      'speed = "fast"  # outside [chat], ignored',
    ].join('\n')),
    { model: 'claude-code/sonnet-5' },
  )
})

test('yields null for empty, chat-less, or malformed content', () => {
  assert.equal(parseSolDeclaredChatDefaults(''), null)
  assert.equal(parseSolDeclaredChatDefaults('[appearance]\ntheme = "dark"'), null)
  assert.equal(parseSolDeclaredChatDefaults('[chat]\ndefault_model = "unterminated'), null)
  assert.equal(parseSolDeclaredChatDefaults('[chat]\n= broken'), null)
})
