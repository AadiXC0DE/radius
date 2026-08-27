import assert from 'node:assert/strict'
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  AgentHarnessSecretStore,
  agentHarnessSecretKey,
} from '../../src/main/lib/agent-runtime/agent-harness-secret-store.ts'
import {
  AGENT_HARNESS_API_KEY_FIELD,
  migrateLegacyAgentHarnessSecrets,
} from '../../src/main/lib/agent-runtime/agent-harness-secrets.ts'

type MemoryState = {
  version: 1
  secrets: Record<string, string>
}

function memoryStore(options: {
  failSave?: boolean
  failNextReadAfterSave?: boolean
} = {}) {
  let state: MemoryState | null = null
  let failRead = false
  const store = new AgentHarnessSecretStore({
    createBackend: () => ({
      load: async () => {
        if (failRead) {
          failRead = false
          throw new Error('transient decrypt failure')
        }
        return state ? structuredClone(state) : null
      },
      save: async (next) => {
        if (options.failSave) throw new Error('keychain unavailable')
        state = structuredClone(next)
        if (options.failNextReadAfterSave) failRead = true
      },
      clear: async () => {
        state = null
      },
    }),
  })
  return { store, readState: () => state }
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

test('encrypted harness secrets are keyed by harness, lane, and field and can be cleared', async () => {
  const { store, readState } = memoryStore()
  const cursor = { harnessId: 'cursor', setupLaneId: 'cursor-api-key', fieldId: 'apiKey' }
  const claude = { harnessId: 'claude-code', setupLaneId: 'claude-api-key', fieldId: 'apiKey' }

  await store.set(cursor, ' cursor-secret ')
  await store.set(claude, 'claude-secret')

  assert.equal(await store.get(cursor), 'cursor-secret')
  assert.deepEqual(await store.getLaneSecrets('claude-code', 'claude-api-key', ['apiKey']), {
    apiKey: 'claude-secret',
  })
  assert.deepEqual(readState()?.secrets, {
    [agentHarnessSecretKey(cursor)]: 'cursor-secret',
    [agentHarnessSecretKey(claude)]: 'claude-secret',
  })

  await store.clear(cursor)
  assert.equal(await store.get(cursor), null)
  assert.equal(await store.get(claude), 'claude-secret')
})

test('save and verification failures reject without reporting a usable secret', async () => {
  const reference = { harnessId: 'cursor', setupLaneId: 'cursor-api-key', fieldId: 'apiKey' }
  const saveFailure = memoryStore({ failSave: true }).store
  await assert.rejects(saveFailure.set(reference, 'secret'), /keychain unavailable/)
  assert.equal(await saveFailure.get(reference), null)

  const verifyFailure = memoryStore({ failNextReadAfterSave: true }).store
  await assert.rejects(verifyFailure.set(reference, 'secret'), /transient decrypt failure/)
})

test('Cursor migration is idempotent and preserves plaintext when encrypted verification fails', async () => {
  const root = await mkdtemp(join(tmpdir(), 'radius-cursor-secret-migration-'))
  const legacyPath = join(root, 'cursor-agent-auth.json')
  const env = { RADIUS_CURSOR_AGENT_AUTH_FILE: legacyPath }
  const reference = { harnessId: 'cursor', setupLaneId: 'cursor-api-key', fieldId: AGENT_HARNESS_API_KEY_FIELD }
  try {
    await writeFile(legacyPath, JSON.stringify({ apiKey: 'cursor-legacy' }))
    const interrupted = memoryStore({ failNextReadAfterSave: true }).store
    await assert.rejects(
      migrateLegacyAgentHarnessSecrets('cursor', 'cursor-api-key', { store: interrupted, env }),
      /transient decrypt failure/,
    )
    assert.equal(await exists(legacyPath), true)

    await migrateLegacyAgentHarnessSecrets('cursor', 'cursor-api-key', { store: interrupted, env })
    assert.equal(await interrupted.get(reference), 'cursor-legacy')
    assert.equal(await exists(legacyPath), false)
    await migrateLegacyAgentHarnessSecrets('cursor', 'cursor-api-key', { store: interrupted, env })
    assert.equal(await interrupted.get(reference), 'cursor-legacy')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('Claude legacy side-file migration removes the plaintext file only after secure storage succeeds', async () => {
  const root = await mkdtemp(join(tmpdir(), 'radius-claude-secret-migration-'))
  const legacyPath = join(root, 'api-key', '.radius-credentials.json')
  const env = { BROWSER_SHELL_RADIUS_CLAUDE_HOME: root }
  const { store } = memoryStore()
  try {
    await mkdir(join(root, 'api-key'), { recursive: true })
    await writeFile(legacyPath, JSON.stringify({ ANTHROPIC_API_KEY: 'claude-legacy' }))
    await migrateLegacyAgentHarnessSecrets('claude-code', 'claude-api-key', { store, env })
    assert.equal(await store.get({
      harnessId: 'claude-code',
      setupLaneId: 'claude-api-key',
      fieldId: AGENT_HARNESS_API_KEY_FIELD,
    }), 'claude-legacy')
    assert.equal(await exists(legacyPath), false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('Codex migration strips only recognized credential fields from the isolated API-key home', async () => {
  const root = await mkdtemp(join(tmpdir(), 'radius-codex-secret-migration-'))
  const home = join(root, 'api-key')
  const authPath = join(home, 'auth.json')
  const env = { BROWSER_SHELL_RADIUS_CODEX_HOME: root }
  const { store } = memoryStore()
  try {
    await mkdir(home, { recursive: true })
    await writeFile(join(home, 'config.toml'), [
      'model_provider = "azure"',
      '[model_providers.azure]',
      'name = "Azure OpenAI"',
      'base_url = "https://example.openai.azure.com/openai"',
      'env_key = "MY_AZURE_KEY"',
      '',
    ].join('\n'))
    await writeFile(authPath, JSON.stringify({
      MY_AZURE_KEY: 'codex-legacy',
      access_token: 'stale-token',
      refresh_token: 'stale-refresh',
      auth_mode: 'api-key',
      unrelatedPreference: 'preserve-me',
    }))

    await migrateLegacyAgentHarnessSecrets('codex', 'codex-api-key', { store, env })

    assert.equal(await store.get({
      harnessId: 'codex',
      setupLaneId: 'codex-api-key',
      fieldId: AGENT_HARNESS_API_KEY_FIELD,
    }), 'codex-legacy')
    assert.deepEqual(JSON.parse(await readFile(authPath, 'utf8')), {
      unrelatedPreference: 'preserve-me',
    })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('Codex migration still imports the legacy OPENAI_API_KEY field', async () => {
  const root = await mkdtemp(join(tmpdir(), 'radius-codex-openai-secret-migration-'))
  const home = join(root, 'api-key')
  const authPath = join(home, 'auth.json')
  const env = { BROWSER_SHELL_RADIUS_CODEX_HOME: root }
  const { store } = memoryStore()
  try {
    await mkdir(home, { recursive: true })
    await writeFile(join(home, 'config.toml'), '# built-in OpenAI provider\n')
    await writeFile(authPath, JSON.stringify({ OPENAI_API_KEY: 'codex-openai-legacy' }))

    await migrateLegacyAgentHarnessSecrets('codex', 'codex-api-key', { store, env })

    assert.equal(await store.get({
      harnessId: 'codex',
      setupLaneId: 'codex-api-key',
      fieldId: AGENT_HARNESS_API_KEY_FIELD,
    }), 'codex-openai-legacy')
    assert.equal(await exists(authPath), false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
