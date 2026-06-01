import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  expandSolBrowserHomePath,
  solBrowserStatePath,
  solPiSessionsRoot,
} from '../../src/main/lib/persistence/sol-browser-state.ts'
import {
  solBrowserConfigRoot,
  solMemoryRoot,
  solMemoryRolloutsRoot,
} from '../../src/main/lib/memory/memory-config.ts'

test('memory filesystem artifacts live under the Sol browser user-root config folder', () => {
  const previous = process.env.SOL_BROWSER_HOME
  const dir = mkdtempSync(join(tmpdir(), 'sol-browser-home-'))
  try {
    process.env.SOL_BROWSER_HOME = dir
    assert.equal(solBrowserConfigRoot(), dir)
    assert.equal(solMemoryRoot(), join(dir, 'memories'))
    assert.equal(solMemoryRolloutsRoot(), join(dir, 'memory-rollouts'))
  } finally {
    if (previous === undefined) delete process.env.SOL_BROWSER_HOME
    else process.env.SOL_BROWSER_HOME = previous
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Sol browser durable state uses the shared user-root layout', () => {
  const previous = process.env.SOL_BROWSER_HOME
  const dir = mkdtempSync(join(tmpdir(), 'sol-browser-home-'))
  try {
    process.env.SOL_BROWSER_HOME = dir
    assert.equal(solBrowserStatePath('agent-chat.sqlite'), join(dir, 'state', 'agent-chat.sqlite'))
    assert.equal(solPiSessionsRoot(), join(dir, 'pi-sessions'))
  } finally {
    if (previous === undefined) delete process.env.SOL_BROWSER_HOME
    else process.env.SOL_BROWSER_HOME = previous
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Sol browser home supports tilde expansion', () => {
  assert.equal(expandSolBrowserHomePath('~/example-sol-home'), join(homedir(), 'example-sol-home'))
  assert.equal(expandSolBrowserHomePath('~'), homedir())
})
