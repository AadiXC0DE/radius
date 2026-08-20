import {
  CODEX_BRIDGE_API_KEY_CREDENTIAL_SOURCE,
  CODEX_BRIDGE_CHATGPT_CREDENTIAL_SOURCE,
  CODEX_BRIDGE_DEFAULT_CREDENTIAL_SOURCE,
  codexCredentialSourceFromRuntimeModel,
  type CodexBridgeCredentialSource,
} from '@shared/codex/codex-bridge-runtime'
import type { BrowserShellChatStartRequest } from '@shared/chat/contracts'

import type { CodexAppServerClient } from './app-server-client.ts'
import {
  resolveCodexAppServerEnv,
  type CodexHomeMode,
} from './user-config.ts'

export type CodexBridgeNativeConfigMode = CodexHomeMode

export interface CodexBridgeResolvedNativeConfig {
  credentialSource: CodexBridgeCredentialSource
  configMode: CodexBridgeNativeConfigMode
  env: NodeJS.ProcessEnv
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
  options: { cwd?: string; env?: NodeJS.ProcessEnv } = {},
): Promise<CodexBridgeResolvedNativeConfig> {
  const credentialSource = codexCredentialSourceFromRuntimeModel(
    request.context.runtime.model,
    request.context.runtime.credentialSource,
  )
  const configMode = codexHomeModeForCredentialSource(credentialSource)
  return {
    credentialSource: credentialSource ?? CODEX_BRIDGE_DEFAULT_CREDENTIAL_SOURCE,
    configMode,
    env: await resolveCodexAppServerEnv({
      cwd: options.cwd,
      env: options.env,
      homeMode: configMode,
    }),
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
