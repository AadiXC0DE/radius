import {
  CODEX_BRIDGE_DEFAULT_CREDENTIAL_SOURCE,
  codexCredentialSourceFromRuntimeModel,
  codexModelProviderFromCredentialSource,
  parseCodexBridgeCredentialSource,
  type CodexBridgeCredentialSource,
} from '@shared/codex/codex-bridge-runtime'
import type { BrowserShellChatStartRequest } from '@shared/chat/contracts'
import {
  PI_AZURE_OPENAI_PROVIDER_ID,
  PI_OPENAI_API_PROVIDER_ID,
  PI_OPENAI_CODEX_PROVIDER_ID,
} from '@shared/pi/inference-providers'
import {
  readPiProviderApiKey,
  readPiProviderModelsConfig,
} from '@main/lib/pi/pi-auth'

import type { CodexAppServerClient } from './app-server-client.ts'
import {
  loginCodexAppServerWithPiAuth,
  registerCodexBridgePiAuthHandlers,
  type CodexBridgePiAuthResult,
} from './pi-auth.ts'

const CODEX_AZURE_OPENAI_API_KEY_ENV = 'AZURE_OPENAI_API_KEY'

export type CodexBridgeAuthLaneLoginMode = 'chatgpt-auth-tokens' | 'api-key' | 'env-config'

export interface CodexBridgeResolvedAuthLane {
  credentialSource: CodexBridgeCredentialSource
  loginMode: CodexBridgeAuthLaneLoginMode
  env: NodeJS.ProcessEnv
  modelProvider?: string
  config?: Record<string, unknown>
  apiKey?: string
}

function configString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function isPlaceholder(value: string): boolean {
  return /^YOUR[_-]/i.test(value) || value === 'API_KEY'
}

async function resolveOpenAIApiLane(
  env: NodeJS.ProcessEnv,
): Promise<CodexBridgeResolvedAuthLane> {
  const apiKey = await readPiProviderApiKey(PI_OPENAI_API_PROVIDER_ID)
  if (!apiKey?.apiKey) {
    throw new Error('Connect an OpenAI API key in Settings > Providers before starting Codex with the OpenAI API lane.')
  }
  return {
    credentialSource: PI_OPENAI_API_PROVIDER_ID,
    loginMode: 'api-key',
    env,
    modelProvider: codexModelProviderFromCredentialSource(PI_OPENAI_API_PROVIDER_ID),
    apiKey: apiKey.apiKey,
  }
}

async function resolveAzureOpenAILane(
  env: NodeJS.ProcessEnv,
): Promise<CodexBridgeResolvedAuthLane> {
  const [apiKey, providerConfig] = await Promise.all([
    readPiProviderApiKey(PI_AZURE_OPENAI_PROVIDER_ID),
    readPiProviderModelsConfig(PI_AZURE_OPENAI_PROVIDER_ID).catch(() => null),
  ])
  if (!apiKey?.apiKey) {
    throw new Error('Connect an Azure OpenAI key in Settings > Providers before starting Codex with the Azure OpenAI lane.')
  }

  const baseUrl = configString(providerConfig?.baseUrl)
    ?? configString(process.env.AZURE_OPENAI_BASE_URL)
  if (!baseUrl || isPlaceholder(baseUrl)) {
    throw new Error('Configure an Azure OpenAI baseUrl in Pi models.json before starting Codex with the Azure OpenAI lane.')
  }

  const nextEnv = {
    ...env,
    [CODEX_AZURE_OPENAI_API_KEY_ENV]: apiKey.apiKey,
  }
  return {
    credentialSource: PI_AZURE_OPENAI_PROVIDER_ID,
    loginMode: 'env-config',
    env: nextEnv,
    modelProvider: codexModelProviderFromCredentialSource(PI_AZURE_OPENAI_PROVIDER_ID),
    config: {
      model_provider: PI_AZURE_OPENAI_PROVIDER_ID,
      model_providers: {
        [PI_AZURE_OPENAI_PROVIDER_ID]: {
          name: 'Azure OpenAI',
          base_url: baseUrl,
          env_key: CODEX_AZURE_OPENAI_API_KEY_ENV,
          wire_api: 'responses',
        },
      },
    },
  }
}

export async function resolveCodexBridgeAuthLaneForRequest(
  request: BrowserShellChatStartRequest,
): Promise<CodexBridgeResolvedAuthLane> {
  const credentialSource = codexCredentialSourceFromRuntimeModel(
    request.context.runtime.model,
    request.context.runtime.credentialSource,
  )
  const env = { ...process.env }

  if (credentialSource === PI_OPENAI_API_PROVIDER_ID) return resolveOpenAIApiLane(env)
  if (credentialSource === PI_AZURE_OPENAI_PROVIDER_ID) return resolveAzureOpenAILane(env)

  return {
    credentialSource: parseCodexBridgeCredentialSource(credentialSource) ?? CODEX_BRIDGE_DEFAULT_CREDENTIAL_SOURCE,
    loginMode: 'chatgpt-auth-tokens',
    env,
  }
}

export function registerCodexBridgeAuthLaneHandlers(
  client: CodexAppServerClient,
  authLane: CodexBridgeResolvedAuthLane,
): void {
  if (authLane.credentialSource === PI_OPENAI_CODEX_PROVIDER_ID) {
    registerCodexBridgePiAuthHandlers(client)
  }
}

export async function loginCodexAppServerWithAuthLane(
  client: CodexAppServerClient,
  authLane: CodexBridgeResolvedAuthLane,
): Promise<CodexBridgePiAuthResult> {
  if (authLane.loginMode === 'chatgpt-auth-tokens') {
    return loginCodexAppServerWithPiAuth(client)
  }
  if (authLane.loginMode === 'api-key') {
    if (!authLane.apiKey) {
      return {
        ok: false,
        message: 'Connect an OpenAI API key in Settings > Providers before starting Codex with the OpenAI API lane.',
      }
    }
    try {
      await client.request('account/login/start', {
        type: 'apiKey',
        apiKey: authLane.apiKey,
      })
      return { ok: true }
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : String(error),
      }
    }
  }
  return { ok: true }
}
