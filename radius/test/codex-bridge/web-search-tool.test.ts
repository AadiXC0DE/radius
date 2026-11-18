import test from 'node:test'
import assert from 'node:assert/strict'

import { handleCodexDynamicToolCall } from '../../src/main/lib/codex/dynamic-tools.ts'
import {
  CODEX_PLAN_MODE_DYNAMIC_TOOLS,
  codexResponsesUrl,
  createCodexApiKeyWebSearchToolDefinition,
} from '../../src/main/lib/codex/web-search-tool.ts'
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

test('the Responses URL keeps a base URL query string and rejects unusable base URLs', () => {
  assert.equal(
    codexResponsesUrl('https://tenant.openai.azure.com/openai/v1?api-version=2026-01-01'),
    'https://tenant.openai.azure.com/openai/v1/responses?api-version=2026-01-01',
  )
  assert.equal(codexResponsesUrl('https://api.openai.com/v1/'), 'https://api.openai.com/v1/responses')
  assert.equal(codexResponsesUrl('not a url'), null)
  assert.equal(codexResponsesUrl('file:///etc/passwd'), null)
})

const emptySearchResponse = () => new Response('data: {"type":"response.completed","response":{"output":[]}}\n\n', { status: 200 })

test('web_search stays callable in plan mode while browser tools do not', async (t) => {
  const tool = await createCodexApiKeyWebSearchToolDefinition(azureLane, () => 'gpt-6.1-sol')
  t.mock.method(globalThis, 'fetch', async () => emptySearchResponse())
  const call = (allowed?: ReadonlySet<string>) => handleCodexDynamicToolCall({
    params: { tool: 'web_search', callId: 'call-1', arguments: { query: 'radius browser' } },
    definitions: [tool!],
    planMode: true,
    ...(allowed ? { planModeAllowedTools: allowed } : {}),
  })
  assert.equal((await call(CODEX_PLAN_MODE_DYNAMIC_TOOLS)).success, true)
  const blocked = await call()
  assert.equal(blocked.success, false)
  assert.match(JSON.stringify(blocked.contentItems), /Plan mode/)
})

test('stopping the run aborts an in-flight search', async (t) => {
  const tool = await createCodexApiKeyWebSearchToolDefinition(azureLane, () => 'gpt-6.1-sol')
  let seenSignal: AbortSignal | undefined
  t.mock.method(globalThis, 'fetch', (_url: string, init: { signal?: AbortSignal }) => new Promise((_resolve, reject) => {
    seenSignal = init.signal
    init.signal?.addEventListener('abort', () => reject(new Error('aborted')))
  }))
  const run = new AbortController()
  const pending = handleCodexDynamicToolCall({
    params: { tool: 'web_search', callId: 'call-1', arguments: { query: 'radius browser' } },
    definitions: [tool!],
    planMode: false,
    signal: run.signal,
  })
  await new Promise((resolve) => setImmediate(resolve))
  run.abort()
  const result = await pending
  assert.equal(seenSignal?.aborted, true)
  assert.equal(result.success, false)
})

test('a search cut short after its headers arrived is an error, not an empty success', async (t) => {
  const tool = await createCodexApiKeyWebSearchToolDefinition(azureLane, () => 'gpt-6.1-sol')
  const run = new AbortController()
  t.mock.method(globalThis, 'fetch', async () => {
    // Headers are in; the run stops before the body is read.
    run.abort()
    return emptySearchResponse()
  })
  const result = await handleCodexDynamicToolCall({
    params: { tool: 'web_search', callId: 'call-1', arguments: { query: 'radius browser' } },
    definitions: [tool!],
    planMode: false,
    signal: run.signal,
  })
  assert.equal(result.success, false)
  assert.match(JSON.stringify(result.contentItems), /cancelled/)
})
