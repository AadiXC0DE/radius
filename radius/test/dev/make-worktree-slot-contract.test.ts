import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

const repositoryRoot = path.resolve(import.meta.dirname, '../../..')
const makefile = path.join(repositoryRoot, 'Makefile')

function slotFor(directory: string): string {
  const fixtureRoot = mkdtempSync(path.join(tmpdir(), 'radius-make-slot-'))
  const fixtureMakefile = path.join(fixtureRoot, 'Makefile')
  writeFileSync(fixtureMakefile, `include ${makefile}\nprint-slot:\n\t@echo $(SLOT)\n`)
  try {
    return execFileSync('make', [
      '--silent',
      '--no-print-directory',
      '--file',
      fixtureMakefile,
      'print-slot',
      `CURDIR=${directory}`,
    ], {
      cwd: repositoryRoot,
      encoding: 'utf8',
    }).trim()
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true })
  }
}

test('agent-managed worktree roots use a non-default development slot', () => {
  assert.equal(slotFor('/tmp/.cursor/worktrees/example/inspector'), '1')
  assert.equal(slotFor('/tmp/.codex/worktrees/example/inspector'), '1')
  assert.equal(slotFor('/tmp/.radius/worktrees/example/inspector'), '1')
})

test('ordinary repository roots keep the default development slot', () => {
  assert.equal(slotFor('/tmp/inspector'), '0')
})
