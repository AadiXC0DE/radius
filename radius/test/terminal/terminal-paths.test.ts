import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  buildTerminalSessionKey,
  normalizeTerminalProjectPath,
  resolveTerminalCwd,
} from '../../src/main/lib/terminal/terminal-paths.ts'

test('terminal project path must be a real project directory', () => {
  const dir = mkdtempSync(join(tmpdir(), 'radius-terminal-'))
  const file = join(dir, 'package.json')
  writeFileSync(file, '{}')

  try {
    assert.equal(normalizeTerminalProjectPath(` ${dir} `), realpathSync(dir))
    assert.throws(
      () => normalizeTerminalProjectPath('   '),
      /Attach a project before opening the terminal/,
    )
    assert.throws(
      () => normalizeTerminalProjectPath(join(dir, 'missing')),
      /Project path does not exist/,
    )
    assert.throws(
      () => normalizeTerminalProjectPath(file),
      /Project path is not a directory/,
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('terminal session key is scoped by conversation and project root', () => {
  assert.equal(
    buildTerminalSessionKey({
      conversationId: 'conversation-a',
      scopeId: 'scope:project:demo',
      projectPath: '/Users/example/demo',
    }),
    'scope:project:demo:conversation-a:/Users/example/demo:default',
  )
  assert.equal(
    buildTerminalSessionKey({
      conversationId: 'conversation-a',
      scopeId: 'scope:project:demo',
      projectPath: '/Users/example/demo',
      terminalInstanceId: 'terminal-2',
    }),
    'scope:project:demo:conversation-a:/Users/example/demo:terminal-2',
  )
})

test('terminal cwd falls back to the user home directory when no project is provided', () => {
  assert.equal(resolveTerminalCwd(), realpathSync(homedir()))
  assert.equal(resolveTerminalCwd('   '), realpathSync(homedir()))
  assert.equal(resolveTerminalCwd(), resolveTerminalCwd(homedir()))
})
