import assert from 'node:assert/strict'
import test from 'node:test'

import {
  detectTerminalCliAppId,
  normalizeTerminalCliAppId,
  TERMINAL_CLI_APPS,
} from '../../src/shared/terminal/cli-apps.ts'

test('detects a CLI app from the foreground command name', () => {
  assert.equal(
    detectTerminalCliAppId({ commandRunning: true, commandName: 'claude' }),
    'claude-code',
  )
})

test('detects a CLI app from its OSC title prefix when the command name is unavailable', () => {
  // e.g. claude launched through a wrapper script: preexec reports the
  // wrapper's name, but the app still sets its own title.
  assert.equal(
    detectTerminalCliAppId({
      commandRunning: true,
      commandName: 'dev-wrapper',
      title: '✳ Fix logout issue on app updates',
    }),
    'claude-code',
  )
})

test('reports no CLI app for plain commands or an idle prompt', () => {
  assert.equal(
    detectTerminalCliAppId({ commandRunning: true, commandName: 'vim', title: 'notes.md' }),
    null,
  )
  // Snapshot fields linger after exit only in stale reads; not running means
  // nothing owns the tab regardless of what they say.
  assert.equal(
    detectTerminalCliAppId({ commandRunning: false, commandName: 'claude', title: '✳ x' }),
    null,
  )
  assert.equal(detectTerminalCliAppId(null), null)
})

test('normalizes untrusted page-message ids against the registry', () => {
  assert.equal(normalizeTerminalCliAppId('claude-code'), 'claude-code')
  assert.equal(normalizeTerminalCliAppId('not-a-registered-app'), null)
  assert.equal(normalizeTerminalCliAppId(42), null)
  assert.equal(normalizeTerminalCliAppId(null), null)
})

test('every registered CLI app declares at least one detection signal', () => {
  for (const app of TERMINAL_CLI_APPS) {
    assert.ok(app.id.trim(), 'app id must be non-empty')
    assert.ok(
      app.commandNames.length > 0 || (app.titlePrefixes?.length ?? 0) > 0,
      `${app.id} needs a command name or title prefix to be detectable`,
    )
  }
})
