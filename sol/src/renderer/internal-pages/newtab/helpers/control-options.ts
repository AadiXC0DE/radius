import type { BrowserShellChatMode, BrowserShellPermissionMode } from '@shared/chat/contracts'
import type { DefaultChatAgent, DefaultInferenceProvider } from '@shared/settings/contracts'
import {
  clampPiCodexIntelligenceLevelForRuntimeModel,
  clampPiCodexSpeedForRuntimeModel,
  defaultRuntimeModelForPiInferenceProvider,
  getPiRuntimeModelsForProvider,
  intelligenceOptionsForPiRuntimeModel,
  shouldShowPiIntelligenceControl,
  speedOptionsForPiRuntimeModel,
} from '@shared/pi/codex-models'
import { PI_DEFAULT_INFERENCE_PROVIDER_ID } from '@shared/pi/inference-providers'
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

export type ModelOption = string
export type IntelligenceOption = PiCodexIntelligenceLevel
export type SpeedOption = PiCodexSpeed

export const INTELLIGENCE_OPTIONS = PI_CODEX_INTELLIGENCE_OPTIONS
export const SPEED_OPTIONS = PI_CODEX_SPEED_OPTIONS
export const DEFAULT_INTELLIGENCE_OPTION = PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL
export const DEFAULT_SPEED_OPTION = PI_CODEX_DEFAULT_SPEED

export function modelOptionsForInferenceProvider(
  provider: DefaultInferenceProvider,
): readonly ModelOption[] {
  return getPiRuntimeModelsForProvider(provider).map((model) => model.label)
}

export function defaultModelOptionForInferenceProvider(
  provider: DefaultInferenceProvider,
): ModelOption {
  const runtimeModelId = defaultRuntimeModelForPiInferenceProvider(provider)
  const models = getPiRuntimeModelsForProvider(provider)
  return models.find((model) => model.runtimeModelId === runtimeModelId)?.label
    ?? models[0]?.label
    ?? 'GPT-5.5'
}

export function primaryModelOptionsForInferenceProvider(
  provider: DefaultInferenceProvider,
): readonly ModelOption[] {
  const models = getPiRuntimeModelsForProvider(provider)
  const defaultRuntimeModelId = defaultRuntimeModelForPiInferenceProvider(provider)
  const defaultModelLabel = models.find((model) => model.runtimeModelId === defaultRuntimeModelId)?.label
  const featured = models
    .filter((model) => model.rank === 'Default' || model.rank === 'Featured')
    .map((model) => model.label)
  const primary = featured.length > 0 ? featured : models.slice(0, 2).map((model) => model.label)
  return defaultModelLabel
    ? [defaultModelLabel, ...primary.filter((model) => model !== defaultModelLabel)]
    : primary
}

export function otherModelOptionsForInferenceProvider(
  provider: DefaultInferenceProvider,
): readonly ModelOption[] {
  const primaryModels = new Set(primaryModelOptionsForInferenceProvider(provider))
  return getPiRuntimeModelsForProvider(provider)
    .filter((model) => !primaryModels.has(model.label))
    .map((model) => model.label)
}

export function fastModelOptionsForInferenceProvider(
  provider: DefaultInferenceProvider,
): readonly ModelOption[] {
  return getPiRuntimeModelsForProvider(provider)
    .filter((model) => model.supportsPrioritySpeed === true)
    .map((model) => model.label)
}

export const MODEL_OPTIONS = modelOptionsForInferenceProvider(PI_DEFAULT_INFERENCE_PROVIDER_ID)
export const DEFAULT_MODEL_OPTION = defaultModelOptionForInferenceProvider(PI_DEFAULT_INFERENCE_PROVIDER_ID)
export const PRIMARY_MODEL_OPTIONS = primaryModelOptionsForInferenceProvider(PI_DEFAULT_INFERENCE_PROVIDER_ID)
export const OTHER_MODEL_OPTIONS = otherModelOptionsForInferenceProvider(PI_DEFAULT_INFERENCE_PROVIDER_ID)

function modelIdByLabelForProvider(provider: DefaultInferenceProvider): Map<ModelOption, string> {
  return new Map(
    getPiRuntimeModelsForProvider(provider).map((model) => [model.label, model.runtimeModelId]),
  )
}

export function modelOptionsForAgent(_agent: DefaultChatAgent): readonly ModelOption[] {
  return MODEL_OPTIONS
}

export function modelIdForLabel(label: ModelOption): string
export function modelIdForLabel(provider: DefaultInferenceProvider, label: ModelOption): string
export function modelIdForLabel(
  providerOrLabel: DefaultInferenceProvider | ModelOption,
  maybeLabel?: ModelOption,
): string {
  const provider = maybeLabel ? providerOrLabel as DefaultInferenceProvider : PI_DEFAULT_INFERENCE_PROVIDER_ID
  const label = maybeLabel ?? providerOrLabel
  return modelIdByLabelForProvider(provider).get(label)
    ?? defaultRuntimeModelForPiInferenceProvider(provider)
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
