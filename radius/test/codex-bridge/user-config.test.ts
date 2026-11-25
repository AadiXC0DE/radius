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
} from '../../src/main/lib/codex/user-config.ts'

test('Codex API key state is derived from an ephemeral encrypted secret', async () => {
  const codexHome = await mkdtemp(join(tmpdir(), 'radius-codex-user-config-'))
  const env = { BROWSER_SHELL_USER_CODEX_HOME: codexHome }
  const authPath = join(codexHome, 'auth.json')
  await writeFile(authPath, JSON.stringify({ existing: true }, null, 2))

  const auth = JSON.parse(await readFile(authPath, 'utf8')) as Record<string, unknown>
  const state = await readUserCodexApiKeyAuthState(env, { apiKey: 'sk-test-codex-key' })

  assert.equal(auth.existing, true)
  assert.equal(auth.OPENAI_API_KEY, undefined)
  assert.equal(state.authMode, 'encrypted')
  assert.equal(state.hasApiKey, true)
  assert.equal(state.configured, true)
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
    apiKeyEnvVar: 'CODEX_API_KEY',
    authMode: null,
    hasApiKey: false,
    hasOpenAiApiKey: false,
    configured: false,
  })

  assert.deepEqual(await readUserCodexApiKeyAuthState(env, { apiKey: 'sk-test-codex-key' }), {
    authPath,
    configPath: join(codexHome, 'config.toml'),
    providerId: 'openai',
    providerLabel: 'openai',
    apiKeyEnvVar: 'CODEX_API_KEY',
    authMode: 'encrypted',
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
    'model = "glm-4.7"',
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
    model: 'glm-4.7',
    providerId: 'zlm',
    providerLabel: 'Z.AI',
    apiKeyEnvVar: 'ZLM_API_KEY',
    endpointHost: 'api.z.ai',
    baseUrl: 'https://api.z.ai/api/coding/paas/v4',
  })
})

test('Codex API key provider config follows the active native profile', async () => {
  const codexHome = await mkdtemp(join(tmpdir(), 'radius-codex-user-config-profile-'))
  const env = { BROWSER_SHELL_USER_CODEX_HOME: codexHome }
  const configPath = join(codexHome, 'config.toml')
  await writeFile(configPath, [
    'profile = "work"',
    'model = "gpt-5.5"',
    'model_provider = "openai"',
    'model_reasoning_effort = "low"',
    '',
    '[profiles.work]',
    'model = "gpt-5.6-terra"',
    'model_provider = "azure-work"',
    'model_reasoning_effort = "xhigh"',
    '',
    '[model_providers.azure-work]',
    'name = "Azure Work"',
    'base_url = "https://work.openai.azure.com/openai"',
    'env_key = "WORK_AZURE_KEY"',
    '',
  ].join('\n'))

  assert.deepEqual(await readUserCodexApiKeyProviderConfig(env), {
    configPath,
    model: 'gpt-5.6-terra',
    reasoningEffort: 'xhigh',
    providerId: 'azure-work',
    providerLabel: 'Azure Work',
    apiKeyEnvVar: 'WORK_AZURE_KEY',
    endpointHost: 'work.openai.azure.com',
    baseUrl: 'https://work.openai.azure.com/openai',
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

test('Codex app-server env injects the encrypted active-provider API key', async () => {
  const root = await mkdtemp(join(tmpdir(), 'radius-codex-user-config-env-key-'))
  const codexHome = join(root, 'api-key')
  await mkdir(codexHome, { recursive: true })
  await writeFile(join(codexHome, 'config.toml'), [
    'model_provider = "azure-openai"',
    '',
    '[model_providers.azure-openai]',
    'name = "Azure OpenAI"',
    'env_key = "AZURE_OPENAI_API_KEY"',
    '',
  ].join('\n'))
  const env = await resolveCodexAppServerEnv({
    cwd: '/tmp/project',
    homeMode: 'radius-api-key',
    secretValues: { apiKey: 'saved-azure-key' },
    env: {
      BROWSER_SHELL_RADIUS_CODEX_HOME: root,
      AZURE_OPENAI_API_KEY: 'ambient-azure-key',
      CODEX_ACCESS_TOKEN: 'ambient-access-token',
    },
  })

  assert.equal(env.CODEX_HOME, codexHome)
  assert.equal(env.CODEX_WORKING_DIR, '/tmp/project')
  assert.equal(env.AZURE_OPENAI_API_KEY, 'saved-azure-key')
  assert.equal(env.CODEX_ACCESS_TOKEN, undefined)
})

test('Codex app-server env uses CODEX_API_KEY for the built-in OpenAI provider', async () => {
  const root = await mkdtemp(join(tmpdir(), 'radius-codex-user-config-openai-key-'))
  const codexHome = join(root, 'api-key')
  const env = await resolveCodexAppServerEnv({
    cwd: '/tmp/project',
    homeMode: 'radius-api-key',
    secretValues: { apiKey: 'saved-openai-key' },
    env: {
      BROWSER_SHELL_RADIUS_CODEX_HOME: root,
      OPENAI_API_KEY: 'ambient-openai-key',
      CODEX_API_KEY: 'ambient-codex-key',
    },
  })

  assert.equal(env.CODEX_HOME, codexHome)
  assert.equal(env.CODEX_API_KEY, 'saved-openai-key')
  assert.equal(env.OPENAI_API_KEY, undefined)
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
      AZURE_OPENAI_ENDPOINT: 'https://ambient-endpoint.example.test',
      OPENAI_BASE_URL: 'https://ambient-proxy.example.test/v1',
    },
  })

  const isolatedHome = join(radiusCodexRoot, 'chatgpt')
  const isolatedConfig = await readFile(join(isolatedHome, 'config.toml'), 'utf8')
  assert.equal(env.CODEX_HOME, isolatedHome)
  assert.equal(env.BROWSER_SHELL_USER_CODEX_HOME, isolatedHome)
  assert.equal(env.AZURE_OPENAI_API_KEY, undefined)
  assert.equal(env.AZURE_OPENAI_ENDPOINT, undefined)
  assert.equal(env.OPENAI_BASE_URL, undefined)
  assert.doesNotMatch(isolatedConfig, /model_provider\s*=\s*"azure-openai"/)
  assert.equal(await readFile(join(globalHome, 'config.toml'), 'utf8'), globalConfig)
})
