import test from 'node:test'
import assert from 'node:assert/strict'

import { createCodexApiKeyWebSearchToolDefinition } from '../../src/main/lib/codex/web-search-tool.ts'
import type { CodexBridgeResolvedNativeConfig } from '../../src/main/lib/codex/native-config.ts'

const azureLane: CodexBridgeResolvedNativeConfig = {
  credentialSource: 'codex-api-key',
  configMode: 'radius-api-key',
  env: { AZURE_OPENAI_API_KEY: 'test-key' },
  homePath: '/nonexistent',
  configPath: '/nonexistent/config.toml',
  providerId: 'azure-openai',
  providerLabel: 'Azure OpenAI',
  apiKeyEnvVar: 'AZURE_OPENAI_API_KEY',
  providerBaseUrl: 'https://example.services.ai.azure.com/openai/v1/',
}

test('the API-key lane gets a web_search tool that calls the provider Responses endpoint', async (t) => {
  const tool = await createCodexApiKeyWebSearchToolDefinition(azureLane, () => 'gpt-6.1-sol')
  assert.equal(tool?.name, 'web_search')

  const calls: Array<{ url: string; headers: Record<string, string>; body: { model: string; tools: unknown[] } }> = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: { headers: Record<string, string>; body: string }) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) })
    return new Response('data: {"type":"response.completed","response":{"output":[]}}\n\n', { status: 200 })
  })
  await tool!.execute('call-1', tool!.prepareArguments({ query: 'radius browser' }))

  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://example.services.ai.azure.com/openai/v1/responses')
  assert.equal(calls[0].headers['api-key'], 'test-key')
  assert.equal(calls[0].headers.Authorization, undefined)
  assert.equal(calls[0].body.model, 'gpt-6.1-sol')
  assert.deepEqual(calls[0].body.tools, [{ type: 'web_search' }])
})

test('a non-Azure API-key provider is sent a bearer token', async (t) => {
  const tool = await createCodexApiKeyWebSearchToolDefinition({
    ...azureLane,
    providerId: 'openai',
    providerBaseUrl: 'https://api.openai.com/v1',
    apiKeyEnvVar: 'OPENAI_API_KEY',
    env: { OPENAI_API_KEY: 'sk-test' },
  }, () => 'gpt-5.5')
  let headers: Record<string, string> = {}
  t.mock.method(globalThis, 'fetch', async (_url: string, init: { headers: Record<string, string> }) => {
    headers = init.headers
    return new Response('data: {"type":"response.completed","response":{"output":[]}}\n\n', { status: 200 })
  })
  await tool!.execute('call-1', tool!.prepareArguments({ query: 'radius browser' }))
  assert.equal(headers.Authorization, 'Bearer sk-test')
  assert.equal(headers['api-key'], undefined)
})

test('no tool without a key, a base URL, the API-key lane, or with the off switch', async () => {
  const none = (config: CodexBridgeResolvedNativeConfig) => createCodexApiKeyWebSearchToolDefinition(config, () => 'm')
  assert.equal(await none({ ...azureLane, env: {} }), null)
  assert.equal(await none({ ...azureLane, providerBaseUrl: undefined }), null)
  assert.equal(await none({ ...azureLane, credentialSource: 'codex-chatgpt' as CodexBridgeResolvedNativeConfig['credentialSource'] }), null)
  assert.equal(await none({ ...azureLane, env: { ...azureLane.env, RADIUS_CODEX_WEB_SEARCH: '0' } }), null)
})
