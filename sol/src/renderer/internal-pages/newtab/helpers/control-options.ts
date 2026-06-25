import type {
  BrowserShellChatMode,
  BrowserShellPermissionMode,
  BrowserShellRuntimeProvider,
} from '@shared/chat/contracts'
import type { DefaultChatAgent, DefaultInferenceProvider } from '@shared/settings/contracts'
import {
  clampPiCodexIntelligenceLevelForRuntimeModel,
  clampPiCodexSpeedForRuntimeModel,
  defaultRuntimeModelForPiInferenceProvider,
  getPiRuntimeModelsForProvider,
  intelligenceOptionsForPiRuntimeModel,
  shouldShowPiIntelligenceControl,
  speedOptionsForPiRuntimeModel,
  type PiCodexModelOption,
} from '@shared/pi/codex-models'
import {
  PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL,
  PI_CODEX_DEFAULT_SPEED,
  PI_CODEX_INTELLIGENCE_OPTIONS,
  PI_CODEX_SPEED_OPTIONS,
  type PiCodexIntelligenceLevel,
  type PiCodexSpeed,
} from '@shared/pi/codex-runtime-settings'
import { resolveRuntimeModelForDefaultInferenceProvider } from '@renderer/features/chat/runtime/browser-shell-runtime-selection'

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

export type ModelOption = PiCodexModelOption
export type IntelligenceOption = PiCodexIntelligenceLevel
export type SpeedOption = PiCodexSpeed

export const INTELLIGENCE_OPTIONS = PI_CODEX_INTELLIGENCE_OPTIONS
export const SPEED_OPTIONS = PI_CODEX_SPEED_OPTIONS
export const DEFAULT_INTELLIGENCE_OPTION = PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL
export const DEFAULT_SPEED_OPTION = PI_CODEX_DEFAULT_SPEED

export function modelOptionsForInferenceProvider(
  provider: DefaultInferenceProvider,
): readonly ModelOption[] {
  return getPiRuntimeModelsForProvider(provider)
}

function fallbackModelOptionForProvider(provider: DefaultInferenceProvider): ModelOption {
  const runtimeModelId = defaultRuntimeModelForPiInferenceProvider(provider)
  return {
    modelId: runtimeModelId.split('/').pop() ?? runtimeModelId,
    runtimeModelId,
    label: runtimeModelId,
    description: '',
    thinking: true,
    supportsImages: false,
  }
}

export function modelOptionForRuntimeModelId(
  provider: DefaultInferenceProvider,
  runtimeModelId: string,
): ModelOption | undefined {
  return getPiRuntimeModelsForProvider(provider)
    .find((model) => model.runtimeModelId === runtimeModelId)
}

export function defaultModelOptionForInferenceProvider(
  provider: DefaultInferenceProvider,
): ModelOption {
  const runtimeModelId = defaultRuntimeModelForPiInferenceProvider(provider)
  const models = getPiRuntimeModelsForProvider(provider)
  return models.find((model) => model.runtimeModelId === runtimeModelId)
    ?? models[0]
    ?? fallbackModelOptionForProvider(provider)
}

export function modelIdForInferenceProvider(
  provider: DefaultInferenceProvider,
  selectedRuntimeModelId?: string | null,
): string {
  return resolveRuntimeModelForDefaultInferenceProvider(selectedRuntimeModelId, provider)
}

export function primaryModelOptionsForInferenceProvider(
  provider: DefaultInferenceProvider,
): readonly ModelOption[] {
  const models = getPiRuntimeModelsForProvider(provider)
  const defaultRuntimeModelId = defaultRuntimeModelForPiInferenceProvider(provider)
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
  return getPiRuntimeModelsForProvider(provider)
    .filter((model) => !primaryModels.has(model.runtimeModelId))
}

export function fastModelOptionsForInferenceProvider(
  provider: DefaultInferenceProvider,
): readonly ModelOption[] {
  return getPiRuntimeModelsForProvider(provider)
    .filter((model) => model.supportsPrioritySpeed === true)
}

export function compactModelLabel(label: string): string {
  return label.replace(/^GPT[-\s]*/i, '')
}

export function intelligenceLabelForId(id: IntelligenceOption): string {
  return INTELLIGENCE_OPTIONS.find((option) => option.id === id)?.label ?? 'Extra High'
}

export function intelligenceOptionsForModelId(runtimeModelId: string) {
  return intelligenceOptionsForPiRuntimeModel(runtimeModelId)
}

export function speedOptionsForModelId(runtimeModelId: string) {
  return speedOptionsForPiRuntimeModel(runtimeModelId)
}

export function shouldShowIntelligenceForModelId(runtimeModelId: string): boolean {
  return shouldShowPiIntelligenceControl(runtimeModelId)
}

export function clampIntelligenceForModelId(
  runtimeModelId: string,
  level?: string | null,
): IntelligenceOption {
  return clampPiCodexIntelligenceLevelForRuntimeModel(runtimeModelId, level)
}

export function clampSpeedForModelId(
  runtimeModelId: string,
  speed?: string | null,
): SpeedOption {
  return clampPiCodexSpeedForRuntimeModel(runtimeModelId, speed)
}
