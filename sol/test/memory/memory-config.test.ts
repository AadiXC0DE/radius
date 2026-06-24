import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  expandSolBrowserHomePath,
  solBrowserHome,
  solBrowserStatePath,
  solPiSessionsRoot,
} from '../../src/main/lib/persistence/sol-browser-state.ts'
import {
  solBrowserConfigRoot,
  solMemoryRoot,
  solMemoryRolloutsRoot,
} from '../../src/main/lib/memory/memory-config.ts'

function restoreEnv(name: string, previous: string | undefined): void {
  if (previous === undefined) delete process.env[name]
  else process.env[name] = previous
}

function withSolHomeEnv<T>(action: () => T): T {
  const previousSolHome = process.env.SOL_HOME
  const previousLegacyHome = process.env.SOL_BROWSER_HOME
  try {
    return action()
  } finally {
    restoreEnv('SOL_HOME', previousSolHome)
    restoreEnv('SOL_BROWSER_HOME', previousLegacyHome)
  }
}

test('memory filesystem artifacts live under the Sol user-root config folder', () => {
  withSolHomeEnv(() => {
    const dir = mkdtempSync(join(tmpdir(), 'sol-home-'))
    try {
      process.env.SOL_HOME = dir
      assert.equal(solBrowserConfigRoot(), dir)
      assert.equal(solMemoryRoot(), join(dir, 'memories'))
      assert.equal(solMemoryRolloutsRoot(), join(dir, 'memory-rollouts'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

test('Sol durable state uses the shared user-root layout', () => {
  withSolHomeEnv(() => {
    const dir = mkdtempSync(join(tmpdir(), 'sol-home-'))
    try {
      process.env.SOL_HOME = dir
      assert.equal(solBrowserStatePath('agent-chat.sqlite'), join(dir, 'state', 'agent-chat.sqlite'))
      assert.equal(solPiSessionsRoot(), join(dir, 'pi-sessions'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

test('Sol home defaults to ~/.sol', () => {
  withSolHomeEnv(() => {
    delete process.env.SOL_HOME
    delete process.env.SOL_BROWSER_HOME
    assert.equal(solBrowserHome(), join(homedir(), '.sol'))
  })
})

test('Sol home supports tilde expansion', () => {
  assert.equal(expandSolBrowserHomePath('~/example-sol-home'), join(homedir(), 'example-sol-home'))
  assert.equal(expandSolBrowserHomePath('~'), homedir())
})

test('Sol home prefers SOL_HOME while preserving SOL_BROWSER_HOME as a fallback', () => {
  withSolHomeEnv(() => {
    const root = mkdtempSync(join(tmpdir(), 'sol-home-env-'))
    const solHome = join(root, 'new-sol-home')
    const legacyHome = join(root, 'legacy-sol-home')
    try {
      process.env.SOL_HOME = solHome
      process.env.SOL_BROWSER_HOME = legacyHome
      assert.equal(solBrowserHome(), solHome)
      assert.equal(solBrowserStatePath('agent-chat.sqlite'), join(solHome, 'state', 'agent-chat.sqlite'))

      delete process.env.SOL_HOME
      assert.equal(solBrowserHome(), legacyHome)
      assert.equal(solBrowserStatePath('agent-chat.sqlite'), join(legacyHome, 'state', 'agent-chat.sqlite'))
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
