import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  buildCodexAppServerEnv,
  readUserCodexApiKeyAuthState,
  readUserCodexApiKeyProviderConfig,
  resolveCodexAppServerEnv,
  saveUserCodexApiKey,
} from '../../src/main/lib/codex/user-config.ts'

test('Codex API key setup writes Codex-owned auth.json', async () => {
  const codexHome = await mkdtemp(join(tmpdir(), 'radius-codex-user-config-'))
  const env = { BROWSER_SHELL_USER_CODEX_HOME: codexHome }
  const authPath = join(codexHome, 'auth.json')
  await writeFile(authPath, JSON.stringify({ existing: true }, null, 2))

  const savedPath = await saveUserCodexApiKey('  sk-test-codex-key  ', env)
  const auth = JSON.parse(await readFile(authPath, 'utf8')) as Record<string, unknown>

  assert.equal(savedPath, authPath)
  assert.equal(auth.existing, true)
  assert.equal(auth.auth_mode, 'apikey')
  assert.equal(auth.OPENAI_API_KEY, 'sk-test-codex-key')
})

test('Codex API key setup writes the Azure provider env key from config.toml', async () => {
  const codexHome = await mkdtemp(join(tmpdir(), 'radius-codex-user-config-azure-'))
  const env = { BROWSER_SHELL_USER_CODEX_HOME: codexHome }
  const authPath = join(codexHome, 'auth.json')
  const configPath = join(codexHome, 'config.toml')
  await writeFile(configPath, [
    'model_provider = "azure-openai"',
    '',
    '[model_providers.azure-openai]',
    'name = "Azure OpenAI"',
    'base_url = "https://example.openai.azure.com/openai/v1"',
    'wire_api = "responses"',
    '',
  ].join('\n'))
  await writeFile(authPath, JSON.stringify({
    auth_mode: 'chatgpt',
    OPENAI_API_KEY: 'stale-openai-key',
  }, null, 2))

  await saveUserCodexApiKey('azure-test-key', env)
  const auth = JSON.parse(await readFile(authPath, 'utf8')) as Record<string, unknown>
  const state = await readUserCodexApiKeyAuthState(env)

  assert.equal(auth.auth_mode, 'apikey')
  assert.equal(auth.AZURE_OPENAI_API_KEY, 'azure-test-key')
  assert.equal(auth.OPENAI_API_KEY, undefined)
  assert.equal(state.providerId, 'azure-openai')
  assert.equal(state.providerLabel, 'Azure OpenAI')
  assert.equal(state.apiKeyEnvVar, 'AZURE_OPENAI_API_KEY')
  assert.equal(state.hasApiKey, true)
  assert.equal(state.configured, true)
})

test('Codex API key setup replaces ChatGPT auth mode and clears stale session tokens', async () => {
  const codexHome = await mkdtemp(join(tmpdir(), 'radius-codex-user-config-chatgpt-'))
  const env = { BROWSER_SHELL_USER_CODEX_HOME: codexHome }
  const authPath = join(codexHome, 'auth.json')
  await writeFile(authPath, JSON.stringify({
    auth_mode: 'chatgpt',
    tokens: {
      access_token: 'access-token',
      refresh_token: 'refresh-token',
      id_token: 'id-token',
      account_id: 'account-id',
    },
    last_refresh: '2026-07-01T05:13:12.315041Z',
    existing: true,
  }, null, 2))

  await saveUserCodexApiKey('sk-test-codex-key', env)
  const auth = JSON.parse(await readFile(authPath, 'utf8')) as Record<string, unknown>

  assert.equal(auth.existing, true)
  assert.equal(auth.auth_mode, 'apikey')
  assert.equal(auth.OPENAI_API_KEY, 'sk-test-codex-key')
  assert.equal(auth.tokens, undefined)
  assert.equal(auth.last_refresh, undefined)
})

test('Codex API key auth state reads native auth.json without exposing the key', async () => {
  const codexHome = await mkdtemp(join(tmpdir(), 'radius-codex-user-config-state-'))
  const env = { BROWSER_SHELL_USER_CODEX_HOME: codexHome }
  const authPath = join(codexHome, 'auth.json')

  assert.deepEqual(await readUserCodexApiKeyAuthState(env), {
    authPath,
    configPath: join(codexHome, 'config.toml'),
    providerId: 'openai',
    providerLabel: 'openai',
    apiKeyEnvVar: 'OPENAI_API_KEY',
    authMode: null,
    hasApiKey: false,
    hasOpenAiApiKey: false,
    configured: false,
  })

  await writeFile(authPath, JSON.stringify({
    auth_mode: 'chatgpt',
    OPENAI_API_KEY: 'sk-test-codex-key',
  }, null, 2))
  assert.deepEqual(await readUserCodexApiKeyAuthState(env), {
    authPath,
    configPath: join(codexHome, 'config.toml'),
    providerId: 'openai',
    providerLabel: 'openai',
    apiKeyEnvVar: 'OPENAI_API_KEY',
    authMode: 'chatgpt',
    hasApiKey: true,
    hasOpenAiApiKey: true,
    configured: false,
  })

  await writeFile(authPath, JSON.stringify({
    auth_mode: 'apikey',
    OPENAI_API_KEY: 'sk-test-codex-key',
  }, null, 2))
  assert.deepEqual(await readUserCodexApiKeyAuthState(env), {
    authPath,
    configPath: join(codexHome, 'config.toml'),
    providerId: 'openai',
    providerLabel: 'openai',
    apiKeyEnvVar: 'OPENAI_API_KEY',
    authMode: 'apikey',
    hasApiKey: true,
    hasOpenAiApiKey: true,
    configured: true,
  })
})

test('Codex API key provider config respects custom model provider env_key', async () => {
  const codexHome = await mkdtemp(join(tmpdir(), 'radius-codex-user-config-provider-'))
  const env = { BROWSER_SHELL_USER_CODEX_HOME: codexHome }
  const configPath = join(codexHome, 'config.toml')
  await writeFile(configPath, [
    'model_provider = "zlm"',
    '',
    '[model_providers.zlm]',
    'name = "Z.AI"',
    'base_url = "https://api.z.ai/api/coding/paas/v4"',
    'env_key = "ZLM_API_KEY"',
    'wire_api = "chat"',
    '',
  ].join('\n'))

  assert.deepEqual(await readUserCodexApiKeyProviderConfig(env), {
    configPath,
    providerId: 'zlm',
    providerLabel: 'Z.AI',
    apiKeyEnvVar: 'ZLM_API_KEY',
  })
})

test('Codex app-server env preserves provider env and base URL while stripping ambient access token', async () => {
  const codexHome = await mkdtemp(join(tmpdir(), 'radius-codex-user-config-env-'))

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

test('Codex app-server env injects the saved active-provider API key', async () => {
  const codexHome = await mkdtemp(join(tmpdir(), 'radius-codex-user-config-env-key-'))
  await writeFile(join(codexHome, 'config.toml'), [
    'model_provider = "azure-openai"',
    '',
    '[model_providers.azure-openai]',
    'name = "Azure OpenAI"',
    'env_key = "AZURE_OPENAI_API_KEY"',
    '',
  ].join('\n'))
  await writeFile(join(codexHome, 'auth.json'), JSON.stringify({
    auth_mode: 'apikey',
    AZURE_OPENAI_API_KEY: 'saved-azure-key',
  }, null, 2))

  const env = await resolveCodexAppServerEnv({
    cwd: '/tmp/project',
    env: {
      BROWSER_SHELL_USER_CODEX_HOME: codexHome,
      AZURE_OPENAI_API_KEY: 'ambient-azure-key',
      CODEX_ACCESS_TOKEN: 'ambient-access-token',
    },
  })

  assert.equal(env.CODEX_HOME, codexHome)
  assert.equal(env.CODEX_WORKING_DIR, '/tmp/project')
  assert.equal(env.AZURE_OPENAI_API_KEY, 'saved-azure-key')
  assert.equal(env.CODEX_ACCESS_TOKEN, undefined)
})

test('isolated ChatGPT home ignores a conflicting global Azure Codex config', async () => {
  const root = await mkdtemp(join(tmpdir(), 'radius-codex-isolated-home-'))
  const globalHome = join(root, 'global-codex')
  const radiusCodexRoot = join(root, 'radius-codex')
  await mkdir(globalHome, { recursive: true })
  const globalConfig = [
    'model = "gpt-5.6-sol"',
    'model_provider = "azure-openai"',
    '',
    '[model_providers.azure-openai]',
    'name = "Azure OpenAI"',
    'base_url = "https://example.openai.azure.com/openai/v1"',
    'wire_api = "responses"',
    '',
  ].join('\n')
  await writeFile(join(globalHome, 'config.toml'), globalConfig)

  const env = await resolveCodexAppServerEnv({
    cwd: '/tmp/project',
    homeMode: 'radius-chatgpt',
    env: {
      CODEX_HOME: globalHome,
      BROWSER_SHELL_RADIUS_CODEX_HOME: radiusCodexRoot,
      AZURE_OPENAI_API_KEY: 'ambient-azure-key',
      OPENAI_BASE_URL: 'https://ambient-proxy.example.test/v1',
    },
  })

  const isolatedHome = join(radiusCodexRoot, 'chatgpt')
  const isolatedConfig = await readFile(join(isolatedHome, 'config.toml'), 'utf8')
  assert.equal(env.CODEX_HOME, isolatedHome)
  assert.equal(env.BROWSER_SHELL_USER_CODEX_HOME, isolatedHome)
  assert.equal(env.AZURE_OPENAI_API_KEY, undefined)
  assert.equal(env.OPENAI_BASE_URL, undefined)
  assert.doesNotMatch(isolatedConfig, /model_provider\s*=\s*"azure-openai"/)
  assert.equal(await readFile(join(globalHome, 'config.toml'), 'utf8'), globalConfig)
})

test('Codex API key setup rejects empty keys', async () => {
  const codexHome = await mkdtemp(join(tmpdir(), 'radius-codex-user-config-empty-'))
  await assert.rejects(
    saveUserCodexApiKey('   ', { BROWSER_SHELL_USER_CODEX_HOME: codexHome }),
    /Paste an API key to continue\./,
  )
})
