import {
  CLAUDE_CODE_DEFAULT_CREDENTIAL_SOURCE,
  type ClaudeCodeCredentialSource,
} from '@shared/claude-code/claude-code-runtime'
import type { BrowserShellChatStartRequest } from '@shared/chat/contracts'

import { getShellEnhancedProcessEnv } from '@main/lib/process-env'

import {
  buildClaudeCodeEnv,
  getUserClaudeCodeConfigStatus,
  scopeClaudeCodeEnvToHome,
  type ClaudeCodeHomeMode,
} from './user-config.ts'

export type ClaudeCodeNativeConfigMode = ClaudeCodeHomeMode

export interface ClaudeCodeResolvedNativeConfig {
  credentialSource: ClaudeCodeCredentialSource
  configMode: ClaudeCodeNativeConfigMode
  connected: boolean
  env: NodeJS.ProcessEnv
}

function claudeCodeHomeModeForSetupLane(setupLaneId: string | undefined): ClaudeCodeHomeMode {
  if (setupLaneId === 'claude-api-key') return 'radius-api-key'
  if (setupLaneId === 'claude-native-config') return 'user'
  return 'radius-oauth'
}

export async function resolveClaudeCodeNativeConfigForRequest(
  request: BrowserShellChatStartRequest,
  options: { cwd?: string } = {},
): Promise<ClaudeCodeResolvedNativeConfig> {
  void request
  // Lazy: the settings store imports electron at module scope, and this module
  // is reachable from electron-free test processes via the session manager.
  const { getNativeSettingsPreferences } = await import('@main/features/settings/settings-preferences-store')
  const preferences = getNativeSettingsPreferences()
  const activeSetupLaneId = preferences.agentHarnessActiveSetupLanes['claude-code']
  const configMode = claudeCodeHomeModeForSetupLane(activeSetupLaneId)
  // Resolve the login-shell env before scoping: scoping copies the env, which
  // would otherwise read as a caller-supplied fixture downstream and skip the
  // probe, handing the CLI launchd's bare PATH.
  const scopedEnv = scopeClaudeCodeEnvToHome(configMode, await getShellEnhancedProcessEnv())
  const status = await getUserClaudeCodeConfigStatus(
    scopedEnv,
    configMode === 'radius-api-key'
      ? { allowOauth: false }
      : configMode === 'radius-oauth'
        ? { allowApiKey: false }
        : {},
  )
  return {
    credentialSource: CLAUDE_CODE_DEFAULT_CREDENTIAL_SOURCE,
    configMode,
    connected: status.connected,
    env: await buildClaudeCodeEnv({
      cwd: options.cwd,
      env: scopedEnv,
      homeMode: configMode,
      disableExperimentalBetas: preferences.claudeCodeDisableExperimentalBetas,
    }),
  }
}
