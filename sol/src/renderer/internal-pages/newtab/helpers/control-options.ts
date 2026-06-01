import type { BrowserShellChatMode, BrowserShellPermissionMode } from '@shared/chat/contracts'
import type { DefaultChatAgent } from '@shared/settings/contracts'
import { PI_CODEX_MODELS, PI_CODEX_DEFAULT_RUNTIME_MODEL_ID } from '@shared/pi/codex-models'
import {
  PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL,
  PI_CODEX_DEFAULT_SPEED,
  PI_CODEX_INTELLIGENCE_OPTIONS,
  PI_CODEX_SPEED_OPTIONS,
  type PiCodexIntelligenceLevel,
  type PiCodexSpeed,
} from '@shared/pi/codex-runtime-settings'
import type { BrowserShellRuntimeProvider } from '@renderer/features/chat/host/browser-shell-chat-host'

export type NewtabMenu = 'permissions' | 'model' | 'branch' | 'project' | null

export const PERMISSION_OPTIONS = ['Default permissions', 'Ask every time', 'Auto approve'] as const

export type PermissionOption = typeof PERMISSION_OPTIONS[number]
export type ModeOption = 'Agent' | 'Plan'

const PERMISSION_OPTION_TO_MODE: Record<PermissionOption, BrowserShellPermissionMode> = {
  'Default permissions': 'default',
  'Ask every time': 'ask',
  'Auto approve': 'auto-approve',
}

export function permissionModeForLabel(label: PermissionOption): BrowserShellPermissionMode {
  return PERMISSION_OPTION_TO_MODE[label]
}

const MODE_OPTION_TO_CHAT_MODE: Record<ModeOption, BrowserShellChatMode> = {
  Agent: 'agent',
  Plan: 'plan',
}

export function chatModeForLabel(label: ModeOption): BrowserShellChatMode {
  return MODE_OPTION_TO_CHAT_MODE[label]
}

export const NEWTAB_RUNTIME_PROVIDER = 'pi' as const
export type NewtabRuntimeProvider = typeof NEWTAB_RUNTIME_PROVIDER

export function providerForAgent(_agent: DefaultChatAgent): BrowserShellRuntimeProvider {
  return NEWTAB_RUNTIME_PROVIDER
}

export function isPlanModeAvailableForAgent(agent: DefaultChatAgent): boolean {
  const provider = providerForAgent(agent)
  return provider === 'pi'
}

export const MODEL_OPTIONS = PI_CODEX_MODELS.map((model) => model.label)
export const DEFAULT_MODEL_OPTION =
  PI_CODEX_MODELS.find((model) => model.runtimeModelId === PI_CODEX_DEFAULT_RUNTIME_MODEL_ID)?.label
    ?? PI_CODEX_MODELS[0]?.label
    ?? 'GPT-5.5'

export type ModelOption = string
export type IntelligenceOption = PiCodexIntelligenceLevel
export type SpeedOption = PiCodexSpeed

export const INTELLIGENCE_OPTIONS = PI_CODEX_INTELLIGENCE_OPTIONS
export const SPEED_OPTIONS = PI_CODEX_SPEED_OPTIONS
export const DEFAULT_INTELLIGENCE_OPTION = PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL
export const DEFAULT_SPEED_OPTION = PI_CODEX_DEFAULT_SPEED

const PRIMARY_MODEL_IDS = new Set(['gpt-5.5', 'gpt-5.4'])
export const PRIMARY_MODEL_OPTIONS = PI_CODEX_MODELS
  .filter((model) => PRIMARY_MODEL_IDS.has(model.modelId))
  .map((model) => model.label)
export const OTHER_MODEL_OPTIONS = PI_CODEX_MODELS
  .filter((model) => !PRIMARY_MODEL_IDS.has(model.modelId))
  .map((model) => model.label)

const MODEL_ID_BY_LABEL = new Map(
  PI_CODEX_MODELS.map((model) => [model.label, model.runtimeModelId]),
)

export function modelOptionsForAgent(_agent: DefaultChatAgent): readonly ModelOption[] {
  return MODEL_OPTIONS
}

export function modelIdForLabel(label: ModelOption): string
export function modelIdForLabel(agent: DefaultChatAgent, label: ModelOption): string
export function modelIdForLabel(
  agentOrLabel: DefaultChatAgent | ModelOption,
  maybeLabel?: ModelOption,
): string {
  const label = maybeLabel ?? agentOrLabel
  return MODEL_ID_BY_LABEL.get(label) ?? PI_CODEX_DEFAULT_RUNTIME_MODEL_ID
}

export function splitModelLabel(label: string): { version: string; detail: string } {
  const [version, ...detailParts] = label.split(' ')
  return { version, detail: detailParts.join(' ') }
}

export function compactModelLabel(label: string): string {
  return label.replace(/^GPT[-\s]*/i, '')
}

export function intelligenceLabelForId(id: IntelligenceOption): string {
  return INTELLIGENCE_OPTIONS.find((option) => option.id === id)?.label ?? 'Extra High'
}
