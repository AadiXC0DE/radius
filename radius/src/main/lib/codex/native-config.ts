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
import { CODEX_REMOTE_AUTH_MISSING_MESSAGE, lendCodexSignIn, type LentCodexSignIn } from './remote-auth.ts'
import type { CodexRemoteSpawn } from './remote-spawn.ts'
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

/** How a sign-in is fetched for Codex on another Mac; replaced in tests. */
export interface CodexRemoteSignIn {
  lend?: () => Promise<LentCodexSignIn | null>
}

/** Only a chat signed in with a ChatGPT account has a sign-in Radius can lend to another Mac. */
export const CODEX_REMOTE_UNSUPPORTED_SIGN_IN_MESSAGE
  = 'This Codex chat uses an API key or your own Codex configuration, which Radius cannot take to another Mac yet. Tell the person that Codex chats signed in with a ChatGPT account can work on other Macs.'

export function registerCodexBridgeNativeConfigHandlers(
  client: CodexAppServerClient,
  nativeConfig: CodexBridgeResolvedNativeConfig,
  remote?: CodexRemoteSpawn,
  signIn: CodexRemoteSignIn = {},
): void {
  void nativeConfig
  if (!remote) return
  // Codex there holds only the access token it was lent. When that stops being
  // accepted it asks here, where the sign-in is kept and renewed.
  client.onServerRequest('account/chatgptAuthTokens/refresh', async () => {
    const lent = await (signIn.lend ?? lendCodexSignIn)()
    if (!lent) throw new Error(CODEX_REMOTE_AUTH_MISSING_MESSAGE)
    return lent
  })
}

export async function prepareCodexAppServerNativeConfig(
  client: CodexAppServerClient,
  nativeConfig: CodexBridgeResolvedNativeConfig,
  remote?: CodexRemoteSpawn,
  signIn: CodexRemoteSignIn = {},
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!remote) return { ok: true }
  if (nativeConfig.configMode !== 'radius-chatgpt') return { ok: false, message: CODEX_REMOTE_UNSUPPORTED_SIGN_IN_MESSAGE }
  const lent = await (signIn.lend ?? lendCodexSignIn)()
  if (!lent) return { ok: false, message: CODEX_REMOTE_AUTH_MISSING_MESSAGE }
  // Sent over the connection that was held until the other Mac identified itself; never in a command line.
  await client.request('account/login/start', { type: 'chatgptAuthTokens', ...lent })
  return { ok: true }
}
