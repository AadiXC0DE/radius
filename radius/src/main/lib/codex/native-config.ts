import {
  CODEX_BRIDGE_API_KEY_CREDENTIAL_SOURCE,
  CODEX_BRIDGE_CHATGPT_CREDENTIAL_SOURCE,
  CODEX_BRIDGE_DEFAULT_CREDENTIAL_SOURCE,
  codexCredentialSourceFromRuntimeModel,
  type CodexBridgeCredentialSource,
} from '@shared/codex/codex-bridge-runtime'
import type { BrowserShellChatStartRequest } from '@shared/chat/contracts'
import { getShellEnhancedProcessEnv } from '@main/lib/process-env'

import { isCloudVmTarget } from '@main/lib/remote-macs/host.ts'
import type { CodexAppServerClient } from './app-server-client.ts'
import { CODEX_REMOTE_AUTH_MISSING_MESSAGE, lendCodexSignIn, type LentCodexSignIn } from './remote-auth.ts'
import type { CodexRemoteSpawn } from './remote-spawn.ts'
import {
  CODEX_DEFAULT_MODEL_PROVIDER,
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
  /** The model and reasoning effort the active `config.toml` names, when it names them. */
  configuredModel?: string
  configuredReasoningEffort?: string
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
    ...(provider.model ? { configuredModel: provider.model } : {}),
    ...(provider.reasoningEffort ? { configuredReasoningEffort: provider.reasoningEffort } : {}),
  }
}

/**
 * The model and effort a chat on the person's own Codex setup gets from their
 * `config.toml`, to be named outright where that file is not: on another Mac.
 * A chat on a Radius sign-in has no such file of the person's.
 */
export function codexConfiguredDefaultsForOtherMac(
  nativeConfig: Pick<CodexBridgeResolvedNativeConfig, 'configMode' | 'configuredModel' | 'configuredReasoningEffort'> | undefined,
): { model?: string; reasoningEffort?: string } | undefined {
  if (nativeConfig?.configMode !== 'user' || !nativeConfig.configuredModel) return undefined
  return {
    model: nativeConfig.configuredModel,
    ...(nativeConfig.configuredReasoningEffort ? { reasoningEffort: nativeConfig.configuredReasoningEffort } : {}),
  }
}

/** How a sign-in is fetched for Codex on another Mac; replaced in tests. */
export interface CodexRemoteSignIn {
  lend?: () => Promise<LentCodexSignIn | null>
}

/** A chat on a key saved in Radius: there is no sign-in to lend, and the key is not sent to another Mac. */
export const CODEX_REMOTE_API_KEY_MESSAGE
  = 'This Codex chat uses an API key saved in Radius, which Radius does not take to another Mac. Tell the person that a Codex chat on their Codex sign-in can work on other Macs.'

/** A chat on a model provider the person set up themselves: its sign-in is theirs, and Radius has none to lend for it. */
export function codexRemoteOwnProviderMessage(providerLabel: string): string {
  return `This Codex chat uses the model provider "${providerLabel}" from the person's own Codex configuration, which Radius cannot take to another Mac yet. Tell the person that a Codex chat on OpenAI's own models can work on other Macs.`
}

/** What decides whether a chat's Codex can be signed in on another Mac. */
export type CodexRemoteSignInSource = Pick<CodexBridgeResolvedNativeConfig, 'configMode' | 'providerId' | 'providerLabel' | 'providerBaseUrl'>

/**
 * Why this chat's Codex cannot be signed in on another Mac, as a sentence for
 * the model; null when it can.
 *
 * What is lent there is the ChatGPT sign-in made in Settings, AI, Other Macs,
 * and it serves any chat on Codex's built-in provider (OpenAI's own models):
 * one signed in with ChatGPT in Radius, and one on the person's own Codex
 * setup when that names no provider of its own. The person's own sign-in in
 * their Codex folder is not read for this, whatever kind it is; on another
 * Mac such a chat runs on the sign-in for other Macs.
 */
export function codexRemoteSignInProblem(source: CodexRemoteSignInSource): string | null {
  if (source.configMode === 'radius-chatgpt') return null
  if (source.configMode !== 'user') return CODEX_REMOTE_API_KEY_MESSAGE
  // An address of its own makes it some other service under the built-in name.
  if (source.providerId === CODEX_DEFAULT_MODEL_PROVIDER && !source.providerBaseUrl) return null
  return codexRemoteOwnProviderMessage(source.providerLabel || source.providerId)
}

function isCloudMacRemoteSpawn(remote?: CodexRemoteSpawn): boolean {
  return Boolean(remote && (remote.host.cloudVmId || isCloudVmTarget(remote.host.target)))
}

export function registerCodexBridgeNativeConfigHandlers(
  client: CodexAppServerClient,
  nativeConfig: CodexBridgeResolvedNativeConfig,
  remote?: CodexRemoteSpawn,
  signIn: CodexRemoteSignIn = {},
): void {
  void nativeConfig
  // Cloud Macs authenticate through the VM-side Egress Gateway and loopback token proxy,
  // never via local keychain token lending.
  if (!remote || isCloudMacRemoteSpawn(remote)) return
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
  if (!remote || isCloudMacRemoteSpawn(remote)) return { ok: true }
  const problem = codexRemoteSignInProblem(nativeConfig)
  if (problem) return { ok: false, message: problem }
  const lent = await (signIn.lend ?? lendCodexSignIn)()
  if (!lent) return { ok: false, message: CODEX_REMOTE_AUTH_MISSING_MESSAGE }
  // Sent over the connection that was held until the other Mac identified itself; never in a command line.
  await client.request('account/login/start', { type: 'chatgptAuthTokens', ...lent })
  return { ok: true }
}
