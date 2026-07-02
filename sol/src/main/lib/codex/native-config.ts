import {
  CODEX_BRIDGE_DEFAULT_CREDENTIAL_SOURCE,
  type CodexBridgeCredentialSource,
} from '@shared/codex/codex-bridge-runtime'
import type { BrowserShellChatStartRequest } from '@shared/chat/contracts'

import type { CodexAppServerClient } from './app-server-client.ts'
import { resolveCodexAppServerEnv } from './user-config.ts'

export type CodexBridgeNativeConfigMode = 'codex-config'

export interface CodexBridgeResolvedNativeConfig {
  credentialSource: CodexBridgeCredentialSource
  configMode: CodexBridgeNativeConfigMode
  env: NodeJS.ProcessEnv
}

export async function resolveCodexBridgeNativeConfigForRequest(
  request: BrowserShellChatStartRequest,
  options: { cwd?: string } = {},
): Promise<CodexBridgeResolvedNativeConfig> {
  void request
  return {
    credentialSource: CODEX_BRIDGE_DEFAULT_CREDENTIAL_SOURCE,
    configMode: 'codex-config',
    env: await resolveCodexAppServerEnv({ cwd: options.cwd }),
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
