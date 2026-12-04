import type { BrowserShellPermissionMode } from './contracts'

/**
 * User-facing permission setting shared by every runtime provider and
 * persisted in `~/.radius/settings.toml` (`[chat] permissions = "..."`).
 * Maps bijectively onto `BrowserShellPermissionMode`; the two vocabularies
 * are kept separate so the hand-edited TOML reads as policy ("manual") while
 * the runtime keeps its historical mode ids ("ask").
 */
export type AgentPermissionSetting = 'manual' | 'auto' | 'edits' | 'full' | 'bypass'

export const AGENT_PERMISSION_SETTINGS: readonly AgentPermissionSetting[] = [
  'manual',
  'auto',
  'edits',
  'full',
  'bypass',
]

const SETTING_TO_MODE: Record<AgentPermissionSetting, BrowserShellPermissionMode> = {
  manual: 'ask',
  auto: 'default',
  edits: 'auto-accept-edits',
  full: 'auto-approve',
  bypass: 'bypass',
}

const MODE_TO_SETTING: Record<BrowserShellPermissionMode, AgentPermissionSetting> = {
  'ask': 'manual',
  'default': 'auto',
  'auto-accept-edits': 'edits',
  'auto-approve': 'full',
  'bypass': 'bypass',
}

export function isAgentPermissionSetting(value: unknown): value is AgentPermissionSetting {
  return typeof value === 'string'
    && (AGENT_PERMISSION_SETTINGS as readonly string[]).includes(value)
}

export function isBrowserShellPermissionMode(value: unknown): value is BrowserShellPermissionMode {
  return value === 'auto-approve' || value === 'auto-accept-edits'
    || value === 'ask' || value === 'default' || value === 'bypass'
}

export function permissionModeFromAgentPermissionSetting(
  setting: unknown,
): BrowserShellPermissionMode | undefined {
  return isAgentPermissionSetting(setting) ? SETTING_TO_MODE[setting] : undefined
}

export function agentPermissionSettingFromPermissionMode(
  mode: unknown,
): AgentPermissionSetting | undefined {
  return isBrowserShellPermissionMode(mode) ? MODE_TO_SETTING[mode] : undefined
}
