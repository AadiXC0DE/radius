import {
  CODEX_BRIDGE_API_KEY_CREDENTIAL_SOURCE,
  CODEX_BRIDGE_CHATGPT_CREDENTIAL_SOURCE,
  CODEX_BRIDGE_DEFAULT_CREDENTIAL_SOURCE,
  codexCredentialSourceFromRuntimeModel,
  type CodexBridgeCredentialSource,
} from '@shared/codex/codex-bridge-runtime'
import type { BrowserShellChatStartRequest } from '@shared/chat/contracts'
import { getShellEnhancedProcessEnv } from '@main/lib/process-env'

import type { CodexAppServerClient } from './app-server-client.ts'
import {
  getUserCodexHome,
  readUserCodexApiKeyProviderConfig,
  resolveCodexAppServerEnv,
  type CodexHomeMode,
} from './user-config.ts'

export type CodexBridgeNativeConfigMode = CodexHomeMode

export interface CodexBridgeResolvedNativeConfig {
  credentialSource: CodexBridgeCredentialSource
  configMode: CodexBridgeNativeConfigMode
  env: NodeJS.ProcessEnv
  homePath: string
  configPath: string
  providerId: string
  providerLabel: string
  endpointHost?: string
  apiKeyEnvVar: string
  providerBaseUrl?: string
}

export function codexHomeModeForCredentialSource(
  credentialSource: CodexBridgeCredentialSource,
): CodexHomeMode {
  if (credentialSource === CODEX_BRIDGE_CHATGPT_CREDENTIAL_SOURCE) return 'radius-chatgpt'
  if (credentialSource === CODEX_BRIDGE_API_KEY_CREDENTIAL_SOURCE) return 'radius-api-key'
  return 'user'
}

export async function resolveCodexBridgeNativeConfigForRequest(
  request: BrowserShellChatStartRequest,
  options: {
    cwd?: string
    env?: NodeJS.ProcessEnv
    environment?: Record<string, string>
    secretValues?: Record<string, string>
  } = {},
): Promise<CodexBridgeResolvedNativeConfig> {
  const credentialSource = codexCredentialSourceFromRuntimeModel(
    request.context.runtime.model,
    request.context.runtime.credentialSource,
  )
  const configMode = codexHomeModeForCredentialSource(credentialSource)
  const loginShellEnv = await getShellEnhancedProcessEnv(options.env ?? process.env)
  const sourceEnv = {
    ...loginShellEnv,
    ...(options.environment ?? {}),
  }
  const env = await resolveCodexAppServerEnv({
    cwd: options.cwd,
    env: sourceEnv,
    homeMode: configMode,
    secretValues: options.secretValues,
  })
  const provider = await readUserCodexApiKeyProviderConfig(env)
  return {
    credentialSource: credentialSource ?? CODEX_BRIDGE_DEFAULT_CREDENTIAL_SOURCE,
    configMode,
    env,
    homePath: getUserCodexHome(env),
    configPath: provider.configPath,
    providerId: provider.providerId,
    providerLabel: provider.providerLabel,
    ...(provider.endpointHost ? { endpointHost: provider.endpointHost } : {}),
    apiKeyEnvVar: provider.apiKeyEnvVar,
    ...(provider.baseUrl ? { providerBaseUrl: provider.baseUrl } : {}),
  }
}

export function registerCodexBridgeNativeConfigHandlers(
  client: CodexAppServerClient,
  nativeConfig: CodexBridgeResolvedNativeConfig,
): void {
  void client
  void nativeConfig
}

export async function prepareCodexAppServerNativeConfig(
  client: CodexAppServerClient,
  nativeConfig: CodexBridgeResolvedNativeConfig,
): Promise<{ ok: true } | { ok: false; message: string }> {
  void client
  void nativeConfig
  return { ok: true }
}
