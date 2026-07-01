import type {
  BrowserShellChatMode,
  BrowserShellPermissionMode,
  BrowserShellRuntimeProvider,
} from '@shared/chat/contracts'
import type { DefaultChatAgent, DefaultInferenceProvider } from '@shared/settings/contracts'
import {
  PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL,
  PI_CODEX_DEFAULT_SPEED,
  PI_CODEX_INTELLIGENCE_OPTIONS,
  PI_CODEX_SPEED_OPTIONS,
  type PiCodexIntelligenceLevel,
  type PiCodexSpeed,
} from '@shared/pi/codex-runtime-settings'
import { CODEX_BRIDGE_PROVIDER_ID } from '@shared/codex/codex-bridge-runtime'
import { CLAUDE_CODE_PROVIDER_ID } from '@shared/claude-code/claude-code-runtime'
import {
  clampRuntimeIntelligenceLevelForRuntimeModel,
  clampRuntimeSpeedForRuntimeModel,
  defaultModelForProvider,
  intelligenceOptionsForRuntimeModel,
  modelsForProvider,
  providerForRuntimeModel,
  shouldShowIntelligenceControlForRuntimeModel,
  speedOptionsForRuntimeModel,
} from '@renderer/features/chat/runtime/browser-shell-runtime-provider-data'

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

export const NEWTAB_RUNTIME_PROVIDER = CLAUDE_CODE_PROVIDER_ID
export type NewtabRuntimeProvider = typeof NEWTAB_RUNTIME_PROVIDER

export function providerForAgent(_agent: DefaultChatAgent): BrowserShellRuntimeProvider {
  return NEWTAB_RUNTIME_PROVIDER
}

/**
 * Resolve the runtime provider for a send from the *selected model*, not a
 * hardcoded default. The model id is the single source of truth, so a Claude
 * model routes to the Claude Code harness even from the newtab surface.
 */
export function providerForRuntimeModelId(runtimeModelId?: string | null): BrowserShellRuntimeProvider {
  return providerForRuntimeModel(runtimeModelId) ?? NEWTAB_RUNTIME_PROVIDER
}

export function isPlanModeAvailableForAgent(agent: DefaultChatAgent): boolean {
  const provider = providerForAgent(agent)
  return provider === CODEX_BRIDGE_PROVIDER_ID || provider === CLAUDE_CODE_PROVIDER_ID
}

export type ModelOption = {
  modelId: string
  runtimeModelId: string
  label: string
  description?: string
  thinking?: boolean
  supportsImages?: boolean
  supportsPrioritySpeed?: boolean
  rank?: string
  disabled?: boolean
}
export type IntelligenceOption = PiCodexIntelligenceLevel
export type SpeedOption = PiCodexSpeed

export const INTELLIGENCE_OPTIONS = PI_CODEX_INTELLIGENCE_OPTIONS
export const SPEED_OPTIONS = PI_CODEX_SPEED_OPTIONS
export const DEFAULT_INTELLIGENCE_OPTION = PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL
export const DEFAULT_SPEED_OPTION = PI_CODEX_DEFAULT_SPEED

function modelIdFromRuntimeModelId(runtimeModelId: string): string {
  return runtimeModelId.split('/').pop() ?? runtimeModelId
}

function runtimeModelOptionsForNewtab(): ModelOption[] {
  return modelsForProvider(NEWTAB_RUNTIME_PROVIDER).map((model) => ({
    modelId: modelIdFromRuntimeModelId(model.id),
    runtimeModelId: model.id,
    label: model.label,
    description: model.description ?? '',
    thinking: model.thinking,
    supportsImages: true,
    supportsPrioritySpeed: model.supportsPrioritySpeed,
    rank: model.rank,
    disabled: model.disabled,
  }))
}

export function modelOptionsForInferenceProvider(
  provider: DefaultInferenceProvider,
): readonly ModelOption[] {
  void provider
  return runtimeModelOptionsForNewtab()
}

function fallbackModelOptionForProvider(provider: DefaultInferenceProvider): ModelOption {
  void provider
  const runtimeModelId = defaultModelForProvider(NEWTAB_RUNTIME_PROVIDER)
  return {
    modelId: modelIdFromRuntimeModelId(runtimeModelId),
    runtimeModelId,
    label: runtimeModelId,
    description: '',
    thinking: true,
    supportsImages: true,
  }
}

export function modelOptionForRuntimeModelId(
  provider: DefaultInferenceProvider,
  runtimeModelId: string,
): ModelOption | undefined {
  return modelOptionsForInferenceProvider(provider)
    .find((model) => model.runtimeModelId === runtimeModelId)
}

export function defaultModelOptionForInferenceProvider(
  provider: DefaultInferenceProvider,
): ModelOption {
  const runtimeModelId = defaultModelForProvider(NEWTAB_RUNTIME_PROVIDER)
  const models = modelOptionsForInferenceProvider(provider)
  return models.find((model) => model.runtimeModelId === runtimeModelId)
    ?? models[0]
    ?? fallbackModelOptionForProvider(provider)
}

export function modelIdForInferenceProvider(
  provider: DefaultInferenceProvider,
  selectedRuntimeModelId?: string | null,
): string {
  const models = modelOptionsForInferenceProvider(provider)
  return models.some((model) => model.runtimeModelId === selectedRuntimeModelId)
    ? selectedRuntimeModelId as string
    : defaultModelForProvider(NEWTAB_RUNTIME_PROVIDER)
}

export function primaryModelOptionsForInferenceProvider(
  provider: DefaultInferenceProvider,
): readonly ModelOption[] {
  const models = modelOptionsForInferenceProvider(provider)
  const defaultRuntimeModelId = defaultModelForProvider(NEWTAB_RUNTIME_PROVIDER)
  const defaultModel = models.find((model) => model.runtimeModelId === defaultRuntimeModelId)
  const featured = models
    .filter((model) => model.rank === 'Default' || model.rank === 'Featured')
  const primary = featured.length > 0 ? featured : models.slice(0, 2)
  return defaultModel
    ? [defaultModel, ...primary.filter((model) => model.runtimeModelId !== defaultModel.runtimeModelId)]
    : primary
}

export function otherModelOptionsForInferenceProvider(
  provider: DefaultInferenceProvider,
): readonly ModelOption[] {
  const primaryModels = new Set(
    primaryModelOptionsForInferenceProvider(provider).map((model) => model.runtimeModelId),
  )
  return modelOptionsForInferenceProvider(provider)
    .filter((model) => !primaryModels.has(model.runtimeModelId))
}

export function fastModelOptionsForInferenceProvider(
  provider: DefaultInferenceProvider,
): readonly ModelOption[] {
  return modelOptionsForInferenceProvider(provider)
    .filter((model) => model.supportsPrioritySpeed === true)
}

export function compactModelLabel(label: string): string {
  return label.replace(/^GPT[-\s]*/i, '')
}

export function intelligenceLabelForId(id: IntelligenceOption): string {
  return INTELLIGENCE_OPTIONS.find((option) => option.id === id)?.label ?? 'Extra High'
}

export function intelligenceOptionsForModelId(runtimeModelId: string) {
  return intelligenceOptionsForRuntimeModel(runtimeModelId)
}

export function speedOptionsForModelId(runtimeModelId: string) {
  return speedOptionsForRuntimeModel(runtimeModelId)
}

export function shouldShowIntelligenceForModelId(runtimeModelId: string): boolean {
  return shouldShowIntelligenceControlForRuntimeModel(runtimeModelId)
}

export function clampIntelligenceForModelId(
  runtimeModelId: string,
  level?: string | null,
): IntelligenceOption {
  return clampRuntimeIntelligenceLevelForRuntimeModel(runtimeModelId, level)
}

export function clampSpeedForModelId(
  runtimeModelId: string,
  speed?: string | null,
): SpeedOption {
  return clampRuntimeSpeedForRuntimeModel(runtimeModelId, speed)
}
