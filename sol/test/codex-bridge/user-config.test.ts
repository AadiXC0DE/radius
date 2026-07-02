import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  buildCodexAppServerEnv,
  saveUserCodexApiKey,
} from '../../src/main/lib/codex/user-config.ts'

test('Codex API key setup writes Codex-owned auth.json', async () => {
  const codexHome = await mkdtemp(join(tmpdir(), 'sol-codex-user-config-'))
  const env = { BROWSER_SHELL_USER_CODEX_HOME: codexHome }
  const authPath = join(codexHome, 'auth.json')
  await writeFile(authPath, JSON.stringify({ existing: true }, null, 2))

  const savedPath = await saveUserCodexApiKey('  sk-test-codex-key  ', env)
  const auth = JSON.parse(await readFile(authPath, 'utf8')) as Record<string, unknown>

  assert.equal(savedPath, authPath)
  assert.equal(auth.existing, true)
  assert.equal(auth.OPENAI_API_KEY, 'sk-test-codex-key')
})

test('Codex app-server env preserves provider env and base URL while stripping ambient access token', async () => {
  const codexHome = await mkdtemp(join(tmpdir(), 'sol-codex-user-config-env-'))

  const env = buildCodexAppServerEnv({
    cwd: '/tmp/project',
    env: {
      BROWSER_SHELL_USER_CODEX_HOME: codexHome,
      AZURE_OPENAI_API_KEY: 'azure-test-key',
      OPENAI_BASE_URL: 'https://proxy.example.test/v1',
      CODEX_ACCESS_TOKEN: 'ambient-access-token',
    },
  })

  assert.equal(env.CODEX_HOME, codexHome)
  assert.equal(env.CODEX_WORKING_DIR, '/tmp/project')
  assert.equal(env.AZURE_OPENAI_API_KEY, 'azure-test-key')
  assert.equal(env.OPENAI_BASE_URL, 'https://proxy.example.test/v1')
  assert.equal(env.CODEX_ACCESS_TOKEN, undefined)
})

test('Codex API key setup rejects empty keys', async () => {
  const codexHome = await mkdtemp(join(tmpdir(), 'sol-codex-user-config-empty-'))
  await assert.rejects(
    saveUserCodexApiKey('   ', { BROWSER_SHELL_USER_CODEX_HOME: codexHome }),
    /Paste an API key to continue\./,
  )
})
