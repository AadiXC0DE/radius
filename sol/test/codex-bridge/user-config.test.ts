import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  getUserCodexConfigStatus,
  saveUserCodexApiKey,
} from '../../src/main/lib/codex/user-config.ts'

test('Codex API key setup writes Codex-owned auth.json', async () => {
  const codexHome = await mkdtemp(join(tmpdir(), 'sol-codex-user-config-'))
  const env = { BROWSER_SHELL_USER_CODEX_HOME: codexHome }
  const authPath = join(codexHome, 'auth.json')
  await writeFile(authPath, JSON.stringify({ existing: true }, null, 2))

  const savedPath = await saveUserCodexApiKey('  sk-test-codex-key  ', env)
  const auth = JSON.parse(await readFile(authPath, 'utf8')) as Record<string, unknown>
  const status = await getUserCodexConfigStatus(env)

  assert.equal(savedPath, authPath)
  assert.equal(auth.existing, true)
  assert.equal(auth.OPENAI_API_KEY, 'sk-test-codex-key')
  assert.equal(status.connected, true)
  assert.equal(status.credentialSource, 'auth-file')
  assert.equal(status.credentialType, 'api-key')
  assert.equal(status.providerLabel, 'openai')
  assert.equal(status.authLabel, 'API key')
})

test('Codex config status reports configured provider from config.toml', async () => {
  const codexHome = await mkdtemp(join(tmpdir(), 'sol-codex-user-config-provider-'))
  await writeFile(join(codexHome, 'config.toml'), 'model_provider = "sandbox"\n')

  const status = await getUserCodexConfigStatus({ BROWSER_SHELL_USER_CODEX_HOME: codexHome })

  assert.equal(status.connected, false)
  assert.equal(status.providerLabel, 'sandbox')
  assert.equal(status.authLabel, 'Needs login')
})

test('Codex API key setup rejects empty keys', async () => {
  const codexHome = await mkdtemp(join(tmpdir(), 'sol-codex-user-config-empty-'))
  await assert.rejects(
    saveUserCodexApiKey('   ', { BROWSER_SHELL_USER_CODEX_HOME: codexHome }),
    /Paste an API key to continue\./,
  )
})
