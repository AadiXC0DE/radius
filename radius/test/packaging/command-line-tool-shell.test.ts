import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

import {
  pathContainsDirectory,
  radiusManagedPathBlock,
  radiusShellProfile,
  removeRadiusManagedPathBlock,
  upsertRadiusManagedPathBlock,
} from '../../src/main/features/cli/command-line-tool-shell.ts'

test('selects the profile read by common macOS login shells', () => {
  const existing = new Set(['/Users/example/.profile'])
  assert.deepEqual(radiusShellProfile('/bin/zsh', '/Users/example', () => false), {
    kind: 'zsh',
    path: '/Users/example/.zprofile',
  })
  assert.deepEqual(radiusShellProfile('/bin/bash', '/Users/example', (path) => existing.has(path)), {
    kind: 'bash',
    path: '/Users/example/.profile',
  })
  assert.deepEqual(radiusShellProfile('/opt/homebrew/bin/fish', '/Users/example', () => false), {
    kind: 'fish',
    path: '/Users/example/.config/fish/config.fish',
  })
  assert.equal(radiusShellProfile('/bin/tcsh', '/Users/example', () => false), undefined)
})

test('adds one clearly marked PATH block without replacing unrelated configuration', () => {
  const original = 'export EDITOR=vim\n'
  const once = upsertRadiusManagedPathBlock(original, 'zsh')
  const twice = upsertRadiusManagedPathBlock(once, 'zsh')
  assert.equal(once, twice)
  assert.match(once, /^export EDITOR=vim/mu)
  assert.match(once, /# >>> Radius CLI >>>\nexport PATH="\$HOME\/\.local\/bin:\$PATH"\n# <<< Radius CLI <<</u)
  assert.equal(removeRadiusManagedPathBlock(once), original)
})

test('uses fish syntax and recognizes existing PATH entries exactly', () => {
  assert.match(radiusManagedPathBlock('fish'), /if not contains -- "\$HOME\/\.local\/bin" \$PATH/u)
  assert.match(radiusManagedPathBlock('fish'), /set -gx PATH "\$HOME\/\.local\/bin" \$PATH/u)
  assert.equal(pathContainsDirectory('/usr/bin:/Users/example/.local/bin:/bin', '/Users/example/.local/bin'), true)
  assert.equal(pathContainsDirectory('/usr/bin:/Users/example/.local/bin-old:/bin', '/Users/example/.local/bin'), false)
})

test('a fresh zsh login resolves the managed user-level launcher', { skip: process.platform !== 'darwin' }, () => {
  const homeDirectory = mkdtempSync(join(tmpdir(), 'radius-shell-path-test-'))
  try {
    const binDirectory = join(homeDirectory, '.local', 'bin')
    mkdirSync(binDirectory, { recursive: true })
    symlinkSync(resolve('../packages/radius-cli/dist/radius'), join(binDirectory, 'radius'))
    writeFileSync(join(homeDirectory, '.zprofile'), upsertRadiusManagedPathBlock('', 'zsh'))

    const output = execFileSync('/bin/zsh', ['-lic', 'command -v radius; radius --version'], {
      encoding: 'utf8',
      env: { ...process.env, HOME: homeDirectory },
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim().split(/\r?\n/u)
    assert.equal(output[0], join(binDirectory, 'radius'))
    assert.match(output[1] ?? '', /^\d+\.\d+\.\d+/u)
  } finally {
    rmSync(homeDirectory, { recursive: true, force: true })
  }
})
