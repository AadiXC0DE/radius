import { readFile } from 'node:fs/promises'
import path from 'node:path'

import { CODEX_BRIDGE_API_KEY_CREDENTIAL_SOURCE } from '@shared/codex/codex-bridge-runtime'
import type { ToolDefinition } from '@main/lib/browser-use/types.ts'
import { HOSTED_WEB_SEARCH_TOOL_DEFINITION } from '@main/lib/pi/runtime-extension/tools/web-search-tool.ts'

import type { CodexBridgeResolvedNativeConfig } from './native-config.ts'

async function readApiKey(nativeConfig: CodexBridgeResolvedNativeConfig): Promise<string | null> {
  const fromEnv = nativeConfig.env[nativeConfig.apiKeyEnvVar]?.trim()
  if (fromEnv) return fromEnv
  try {
    const auth = JSON.parse(await readFile(path.join(nativeConfig.homePath, 'auth.json'), 'utf8')) as Record<string, unknown>
    const fromAuth = auth[nativeConfig.apiKeyEnvVar]
    return typeof fromAuth === 'string' && fromAuth.trim() ? fromAuth.trim() : null
  } catch {
    return null
  }
}

/**
 * A `web_search` dynamic tool for Codex runs on an API-key provider (the Azure
 * lane). Codex does not hand its own hosted web search to code-mode models
 * such as gpt-6.1-sol on that lane, although the provider's Responses API
 * serves it, so the agent had no search at all (0 calls in 250 tasks on
 * fleet-250-1111-gpt61sol-900s-r1). This registers Radius's existing search
 * tool against the same endpoint and key the run already uses.
 * RADIUS_CODEX_WEB_SEARCH=0 turns it off.
 */
export async function createCodexApiKeyWebSearchToolDefinition(
  nativeConfig: CodexBridgeResolvedNativeConfig,
  currentModelId: () => string,
): Promise<ToolDefinition | null> {
  if (nativeConfig.env.RADIUS_CODEX_WEB_SEARCH === '0') return null
  if (nativeConfig.credentialSource !== CODEX_BRIDGE_API_KEY_CREDENTIAL_SOURCE) return null
  const baseUrl = nativeConfig.providerBaseUrl?.replace(/\/+$/, '')
  if (!baseUrl) return null
  const apiKey = await readApiKey(nativeConfig)
  if (!apiKey) return null
  const isAzure = /azure/i.test(`${nativeConfig.providerId} ${baseUrl}`)
  const headers: Record<string, string> = {
    ...(isAzure ? { 'api-key': apiKey } : { Authorization: `Bearer ${apiKey}` }),
    accept: 'text/event-stream',
    'content-type': 'application/json',
  }
  return {
    ...HOSTED_WEB_SEARCH_TOOL_DEFINITION,
    execute: (toolCallId, params, signal, onUpdate) => HOSTED_WEB_SEARCH_TOOL_DEFINITION.execute(
      toolCallId,
      params,
      signal,
      onUpdate,
      { hostedSearchTransport: { url: `${baseUrl}/responses`, modelId: currentModelId(), headers } },
    ),
  }
}
