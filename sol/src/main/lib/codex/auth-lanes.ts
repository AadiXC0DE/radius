import {
  CODEX_BRIDGE_DEFAULT_CREDENTIAL_SOURCE,
  type CodexBridgeCredentialSource,
} from '@shared/codex/codex-bridge-runtime'
import type { BrowserShellChatStartRequest } from '@shared/chat/contracts'

import type { CodexAppServerClient } from './app-server-client.ts'
import { buildCodexAppServerEnv } from './user-config.ts'

export type CodexBridgeAuthLaneLoginMode = 'codex-config'

export interface CodexBridgeResolvedAuthLane {
  credentialSource: CodexBridgeCredentialSource
  loginMode: CodexBridgeAuthLaneLoginMode
  env: NodeJS.ProcessEnv
}

export async function resolveCodexBridgeAuthLaneForRequest(
  request: BrowserShellChatStartRequest,
  options: { cwd?: string } = {},
): Promise<CodexBridgeResolvedAuthLane> {
  void request
  return {
    credentialSource: CODEX_BRIDGE_DEFAULT_CREDENTIAL_SOURCE,
    loginMode: 'codex-config',
    env: buildCodexAppServerEnv({ cwd: options.cwd }),
  }
}

export function registerCodexBridgeAuthLaneHandlers(
  client: CodexAppServerClient,
  authLane: CodexBridgeResolvedAuthLane,
): void {
  void client
  void authLane
}

export async function loginCodexAppServerWithAuthLane(
  client: CodexAppServerClient,
  authLane: CodexBridgeResolvedAuthLane,
): Promise<{ ok: true } | { ok: false; message: string }> {
  void client
  void authLane
  return { ok: true }
}
