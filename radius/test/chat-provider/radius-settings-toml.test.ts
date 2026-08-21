import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  parseRadiusDeclaredChatDefaults,
  upsertChatSectionKey,
  writeRadiusChatPermissions,
  writeRadiusDeclaredChatDefaults,
  writeRadiusAgentNetworkAccess,
  readRadiusDeclaredChatDefaults,
  watchRadiusSettingsToml,
} from '../../src/main/features/settings/radius-settings-toml.ts'

class FakeSettingsWatcher extends EventEmitter {
  closeCount = 0

  close(): void {
    this.closeCount += 1
  }
}

test('parses declared chat defaults from the [chat] section', () => {
  assert.deepEqual(
    parseRadiusDeclaredChatDefaults([
      '# Radius settings',
      '[chat]',
      'default_model = "claude-code/fable-5"',
      'intelligence = "xhigh"  # trailing comment',
      'speed = "fast"',
      'permissions = "manual"',
    ].join('\n')),
    {
      model: 'claude-code/fable-5',
      intelligenceLevel: 'xhigh',
      speed: 'fast',
      permissions: 'manual',
    },
  )
})

test('accepts key aliases and unquoted values', () => {
  assert.deepEqual(
    parseRadiusDeclaredChatDefaults([
      '[chat]',
      'model = claude-code/opus-4-8',
      'intelligence_level = high',
    ].join('\n')),
    { model: 'claude-code/opus-4-8', intelligenceLevel: 'high' },
  )
  assert.deepEqual(
    parseRadiusDeclaredChatDefaults('[chat]\neffort = "medium"'),
    { intelligenceLevel: 'medium' },
  )
  assert.deepEqual(
    parseRadiusDeclaredChatDefaults('[chat]\ndefault_effort = low'),
    { intelligenceLevel: 'low' },
  )
})

test('ignores unknown sections and keys instead of failing', () => {
  assert.deepEqual(
    parseRadiusDeclaredChatDefaults([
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
  assert.equal(parseRadiusDeclaredChatDefaults(''), null)
  assert.equal(parseRadiusDeclaredChatDefaults('[appearance]\ntheme = "dark"'), null)
  assert.equal(parseRadiusDeclaredChatDefaults('[chat]\ndefault_model = "unterminated'), null)
  assert.equal(parseRadiusDeclaredChatDefaults('[chat]\n= broken'), null)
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
  assert.deepEqual(parseRadiusDeclaredChatDefaults(next), {
    model: 'claude-code/sonnet-5',
    speed: 'fast',
  })
  assert.match(next, /\[appearance\]\ntheme = "dark"/)
})

test('collapses legacy per-provider permissions into one shared default', () => {
  assert.deepEqual(
    parseRadiusDeclaredChatDefaults([
      '[chat]',
      'default_model = "codex-bridge/gpt-5.5"',
      '',
      '[agents.claude-code]',
      'permissions = "bypass"  # trailing comment',
      '',
      '[agents.codex-bridge]',
      'permissions = manual',
    ].join('\n')),
    {
      model: 'codex-bridge/gpt-5.5',
      permissions: 'manual',
    },
  )
})

test('drops invalid shared and legacy permission values', () => {
  assert.deepEqual(
    parseRadiusDeclaredChatDefaults([
      '[agents.claude-code]',
      'permissions = "yolo"',
      'other_key = "ignored"',
      '[agents.codex-bridge]',
      'permissions = "full"',
    ].join('\n')),
    { permissions: 'full' },
  )
  assert.equal(
    parseRadiusDeclaredChatDefaults('[agents.claude-code]\npermissions = "yolo"'),
    null,
  )
  assert.equal(
    parseRadiusDeclaredChatDefaults('[chat]\npermissions = "yolo"'),
    null,
  )
})

test('parses per-provider network access and drops invalid values', () => {
  assert.deepEqual(
    parseRadiusDeclaredChatDefaults([
      '[agents.codex-bridge]',
      'network_access = true',
      '[agents.claude-code]',
      'network_access = false',
    ].join('\n')),
    { agentNetworkAccess: { 'codex-bridge': true, 'claude-code': false } },
  )
  assert.equal(
    parseRadiusDeclaredChatDefaults('[agents.codex-bridge]\nnetwork_access = sometimes'),
    null,
  )
})

test('writeRadiusChatPermissions round-trips one shared value and preserves [chat]', () => {
  const previousHome = process.env.RADIUS_HOME
  const home = mkdtempSync(join(tmpdir(), 'radius-settings-toml-'))
  process.env.RADIUS_HOME = home
  try {
    writeRadiusDeclaredChatDefaults({ model: 'claude-code/opus-4-8' })
    writeRadiusChatPermissions('auto')
    assert.deepEqual(readRadiusDeclaredChatDefaults(), {
      model: 'claude-code/opus-4-8',
      permissions: 'auto',
    })

    // A second write updates the one global key in place.
    writeRadiusChatPermissions('bypass')
    assert.deepEqual(readRadiusDeclaredChatDefaults(), {
      model: 'claude-code/opus-4-8',
      permissions: 'bypass',
    })
    const contents = readFileSync(join(home, 'settings.toml'), 'utf8')
    assert.equal(contents.match(/permissions =/g)?.length, 1)
    assert.equal(contents.match(/\[chat\]/g)?.length, 1)

    // Unchanged write is a no-op (mtime-independent check via content equality).
    writeRadiusChatPermissions('bypass')
    assert.equal(readFileSync(join(home, 'settings.toml'), 'utf8'), contents)
  } finally {
    if (previousHome === undefined) delete process.env.RADIUS_HOME
    else process.env.RADIUS_HOME = previousHome
    rmSync(home, { recursive: true, force: true })
  }
})

test('writeRadiusAgentNetworkAccess round-trips and preserves shared permissions', () => {
  const previousHome = process.env.RADIUS_HOME
  const home = mkdtempSync(join(tmpdir(), 'radius-settings-toml-'))
  process.env.RADIUS_HOME = home
  try {
    writeRadiusChatPermissions('full')
    writeRadiusAgentNetworkAccess('codex-bridge', false)
    assert.deepEqual(readRadiusDeclaredChatDefaults(), {
      permissions: 'full',
      agentNetworkAccess: { 'codex-bridge': false },
    })

    writeRadiusAgentNetworkAccess('codex-bridge', true)
    assert.deepEqual(readRadiusDeclaredChatDefaults(), {
      permissions: 'full',
      agentNetworkAccess: { 'codex-bridge': true },
    })
    const contents = readFileSync(join(home, 'settings.toml'), 'utf8')
    assert.equal(contents.match(/network_access =/g)?.length, 1)
    assert.equal(contents.match(/\[agents\.codex-bridge\]/g)?.length, 1)
  } finally {
    if (previousHome === undefined) delete process.env.RADIUS_HOME
    else process.env.RADIUS_HOME = previousHome
    rmSync(home, { recursive: true, force: true })
  }
})

test('writeRadiusDeclaredChatDefaults round-trips through the reader', () => {
  const previousHome = process.env.RADIUS_HOME
  const home = mkdtempSync(join(tmpdir(), 'radius-settings-toml-'))
  process.env.RADIUS_HOME = home
  try {
    writeRadiusDeclaredChatDefaults({ model: 'claude-code/opus-4-8' })
    assert.deepEqual(readRadiusDeclaredChatDefaults(), { model: 'claude-code/opus-4-8' })

    // A second write updates in place rather than appending a duplicate;
    // omitted fields (model) keep their existing declarations.
    writeRadiusDeclaredChatDefaults({ model: 'claude-code/sonnet-5' })
    writeRadiusDeclaredChatDefaults({ intelligenceLevel: 'high' })
    writeRadiusDeclaredChatDefaults({ intelligenceLevel: 'medium' })
    assert.deepEqual(readRadiusDeclaredChatDefaults(), {
      model: 'claude-code/sonnet-5',
      intelligenceLevel: 'medium',
    })
    const contents = readFileSync(join(home, 'settings.toml'), 'utf8')
    assert.equal(contents.match(/default_model/g)?.length, 1)
    assert.equal(contents.match(/effort =/g)?.length, 1)
  } finally {
    if (previousHome === undefined) delete process.env.RADIUS_HOME
    else process.env.RADIUS_HOME = previousHome
    rmSync(home, { recursive: true, force: true })
  }
})

test('settings watcher treats asynchronous errors as non-fatal', () => {
  const watcher = new FakeSettingsWatcher()
  const stopWatching = watchRadiusSettingsToml(
    () => assert.fail('failed watcher must not emit changes'),
    () => watcher,
  )

  assert.equal(watcher.listenerCount('error'), 1)
  assert.doesNotThrow(() => {
    watcher.emit('error', Object.assign(new Error('EMFILE: too many open files, watch'), {
      code: 'EMFILE',
    }))
  })
  assert.equal(watcher.closeCount, 1)

  stopWatching()
  assert.equal(watcher.closeCount, 1)
})
