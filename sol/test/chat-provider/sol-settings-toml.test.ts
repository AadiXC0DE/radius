import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  parseSolDeclaredChatDefaults,
  upsertChatSectionKey,
  writeSolDeclaredChatDefaults,
  writeSolAgentPermissions,
  readSolDeclaredChatDefaults,
} from '../../src/main/features/settings/sol-settings-toml.ts'

test('parses declared chat defaults from the [chat] section', () => {
  assert.deepEqual(
    parseSolDeclaredChatDefaults([
      '# Radius settings',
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
  assert.deepEqual(
    parseSolDeclaredChatDefaults('[chat]\neffort = "medium"'),
    { intelligenceLevel: 'medium' },
  )
  assert.deepEqual(
    parseSolDeclaredChatDefaults('[chat]\ndefault_effort = low'),
    { intelligenceLevel: 'low' },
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

test('upsertChatSectionKey creates a [chat] section when absent', () => {
  assert.equal(
    upsertChatSectionKey('', 'model', 'claude-code/opus-4-8'),
    '[chat]\ndefault_model = "claude-code/opus-4-8"\n',
  )
  assert.equal(
    upsertChatSectionKey('[appearance]\ntheme = "dark"', 'model', 'claude-code/sonnet-5'),
    '[appearance]\ntheme = "dark"\n\n[chat]\ndefault_model = "claude-code/sonnet-5"\n',
  )
})

test('upsertChatSectionKey replaces an existing declaration in place (incl. aliases)', () => {
  const source = ['# header', '[chat]', 'model = claude-code/fable-5', 'speed = "fast"'].join('\n')
  assert.equal(
    upsertChatSectionKey(source, 'model', 'claude-code/opus-4-8'),
    ['# header', '[chat]', 'default_model = "claude-code/opus-4-8"', 'speed = "fast"'].join('\n'),
  )
})

test('effort writes use the effort key and migrate a legacy intelligence line in place', () => {
  assert.equal(
    upsertChatSectionKey('', 'intelligenceLevel', 'high'),
    '[chat]\neffort = "high"\n',
  )
  const source = ['[chat]', 'default_model = "claude-code/fable-5"', 'intelligence = "xhigh"'].join('\n')
  assert.equal(
    upsertChatSectionKey(source, 'intelligenceLevel', 'medium'),
    ['[chat]', 'default_model = "claude-code/fable-5"', 'effort = "medium"'].join('\n'),
  )
})

test('upsertChatSectionKey preserves other sections and inserts under the header', () => {
  const source = ['[chat]', 'speed = "fast"', '', '[appearance]', 'theme = "dark"'].join('\n')
  const next = upsertChatSectionKey(source, 'model', 'claude-code/sonnet-5')
  assert.deepEqual(parseSolDeclaredChatDefaults(next), {
    model: 'claude-code/sonnet-5',
    speed: 'fast',
  })
  assert.match(next, /\[appearance\]\ntheme = "dark"/)
})

test('parses per-provider permissions from [agents.*] sections', () => {
  assert.deepEqual(
    parseSolDeclaredChatDefaults([
      '[chat]',
      'default_model = "claude-code/fable-5"',
      '',
      '[agents.claude-code]',
      'permissions = "bypass"  # trailing comment',
      '',
      '[agents.codex-bridge]',
      'permissions = manual',
    ].join('\n')),
    {
      model: 'claude-code/fable-5',
      agentPermissions: { 'claude-code': 'bypass', 'codex-bridge': 'manual' },
    },
  )
})

test('drops invalid permission values and unknown [agents.*] keys', () => {
  assert.deepEqual(
    parseSolDeclaredChatDefaults([
      '[agents.claude-code]',
      'permissions = "yolo"',
      'other_key = "ignored"',
      '[agents.codex-bridge]',
      'permissions = "full"',
    ].join('\n')),
    { agentPermissions: { 'codex-bridge': 'full' } },
  )
  assert.equal(
    parseSolDeclaredChatDefaults('[agents.claude-code]\npermissions = "yolo"'),
    null,
  )
})

test('writeSolAgentPermissions round-trips, upserts in place, and preserves [chat]', () => {
  const previousHome = process.env.SOL_HOME
  const home = mkdtempSync(join(tmpdir(), 'sol-settings-toml-'))
  process.env.SOL_HOME = home
  try {
    writeSolDeclaredChatDefaults({ model: 'claude-code/opus-4-8' })
    writeSolAgentPermissions('claude-code', 'auto')
    assert.deepEqual(readSolDeclaredChatDefaults(), {
      model: 'claude-code/opus-4-8',
      agentPermissions: { 'claude-code': 'auto' },
    })

    // A second write updates in place; other sections stay intact.
    writeSolAgentPermissions('claude-code', 'bypass')
    writeSolAgentPermissions('codex-bridge', 'manual')
    assert.deepEqual(readSolDeclaredChatDefaults(), {
      model: 'claude-code/opus-4-8',
      agentPermissions: { 'claude-code': 'bypass', 'codex-bridge': 'manual' },
    })
    const contents = readFileSync(join(home, 'settings.toml'), 'utf8')
    assert.equal(contents.match(/permissions =/g)?.length, 2)
    assert.equal(contents.match(/\[agents\.claude-code\]/g)?.length, 1)

    // Unchanged write is a no-op (mtime-independent check via content equality).
    writeSolAgentPermissions('claude-code', 'bypass')
    assert.equal(readFileSync(join(home, 'settings.toml'), 'utf8'), contents)
  } finally {
    if (previousHome === undefined) delete process.env.SOL_HOME
    else process.env.SOL_HOME = previousHome
    rmSync(home, { recursive: true, force: true })
  }
})

test('writeSolDeclaredChatDefaults round-trips through the reader', () => {
  const previousHome = process.env.SOL_HOME
  const home = mkdtempSync(join(tmpdir(), 'sol-settings-toml-'))
  process.env.SOL_HOME = home
  try {
    writeSolDeclaredChatDefaults({ model: 'claude-code/opus-4-8' })
    assert.deepEqual(readSolDeclaredChatDefaults(), { model: 'claude-code/opus-4-8' })

    // A second write updates in place rather than appending a duplicate;
    // omitted fields (model) keep their existing declarations.
    writeSolDeclaredChatDefaults({ model: 'claude-code/sonnet-5' })
    writeSolDeclaredChatDefaults({ intelligenceLevel: 'high' })
    writeSolDeclaredChatDefaults({ intelligenceLevel: 'medium' })
    assert.deepEqual(readSolDeclaredChatDefaults(), {
      model: 'claude-code/sonnet-5',
      intelligenceLevel: 'medium',
    })
    const contents = readFileSync(join(home, 'settings.toml'), 'utf8')
    assert.equal(contents.match(/default_model/g)?.length, 1)
    assert.equal(contents.match(/effort =/g)?.length, 1)
  } finally {
    if (previousHome === undefined) delete process.env.SOL_HOME
    else process.env.SOL_HOME = previousHome
    rmSync(home, { recursive: true, force: true })
  }
})
