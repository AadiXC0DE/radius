import {
  CLAUDE_CODE_DEFAULT_CREDENTIAL_SOURCE,
  type ClaudeCodeCredentialSource,
} from '@shared/claude-code/claude-code-runtime'
import type { BrowserShellChatStartRequest } from '@shared/chat/contracts'

import { buildClaudeCodeEnv, getUserClaudeCodeConfigStatus } from './user-config.ts'

export type ClaudeCodeNativeConfigMode = 'claude-config'

export interface ClaudeCodeResolvedNativeConfig {
  credentialSource: ClaudeCodeCredentialSource
  configMode: ClaudeCodeNativeConfigMode
  connected: boolean
  env: NodeJS.ProcessEnv
}

export async function resolveClaudeCodeNativeConfigForRequest(
  request: BrowserShellChatStartRequest,
  options: { cwd?: string } = {},
): Promise<ClaudeCodeResolvedNativeConfig> {
  void request
  const status = await getUserClaudeCodeConfigStatus()
  // Lazy: the settings store imports electron at module scope, and this module
  // is reachable from electron-free test processes via the session manager.
  const { getNativeSettingsPreferences } = await import('@main/features/settings/settings-preferences-store')
  const activeSetupLaneId = getNativeSettingsPreferences().agentHarnessActiveSetupLanes['claude-code']
  return {
    credentialSource: CLAUDE_CODE_DEFAULT_CREDENTIAL_SOURCE,
    configMode: 'claude-config',
    connected: status.connected,
    env: await buildClaudeCodeEnv({ cwd: options.cwd, activeSetupLaneId }),
  }
}
