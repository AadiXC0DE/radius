import type { DefaultChatAgent } from '@shared/settings/contracts'
import {
  applyPiRuntimeModelOverridesFromSettingsPreferences,
  defaultRuntimeModelForPiInferenceProvider,
  getPiRuntimeModelsForProvider,
  PI_CODEX_DEFAULT_RUNTIME_MODEL_ID,
  parsePiRuntimeModel,
  runtimeModelForDefaultPiInferenceProvider,
} from '@shared/pi/codex-models'
import {
  PI_DEFAULT_INFERENCE_PROVIDER_ID,
  type PiInferenceProviderId,
} from '@shared/pi/inference-providers'

import type { BrowserShellRuntimeProvider } from '../host/browser-shell-chat-host'

export type RuntimeProviderModel = {
  id: string
  label: string
  description?: string
  thinking?: boolean
  supportedThinkingLevels?: readonly string[]
  supportsPrioritySpeed?: boolean
  rank?: string
  provider?: string
  disabled?: boolean
}

export type RuntimeProviderDataEntry = {
  label: string
  shortLabel: string
  defaultModel: string
  models: RuntimeProviderModel[]
}

export const RUNTIME_PROVIDER_DATA: Record<BrowserShellRuntimeProvider, RuntimeProviderDataEntry> = {
  pi: {
    label: 'Inference Provider',
    shortLabel: 'Provider',
    defaultModel: PI_CODEX_DEFAULT_RUNTIME_MODEL_ID,
    models: getPiRuntimeModelsForProvider(PI_DEFAULT_INFERENCE_PROVIDER_ID).map((model) => ({
      id: model.runtimeModelId,
      label: model.label,
      description: model.description,
      thinking: model.thinking,
      supportedThinkingLevels: model.supportedThinkingLevels,
      supportsPrioritySpeed: model.supportsPrioritySpeed,
      rank: model.rank,
      provider: 'pi',
      disabled: model.disabled,
    })),
  },
}

export const ENABLED_RUNTIME_PROVIDERS: readonly BrowserShellRuntimeProvider[] = [
  'pi',
]

const DEFAULT_CHAT_AGENT_PROVIDER: Record<DefaultChatAgent, BrowserShellRuntimeProvider> = {
  Pi: 'pi',
}

export function isRuntimeProvider(value: string): value is BrowserShellRuntimeProvider {
  return value in RUNTIME_PROVIDER_DATA
}

export function isEnabledRuntimeProvider(provider?: BrowserShellRuntimeProvider): provider is BrowserShellRuntimeProvider {
  return Boolean(provider && ENABLED_RUNTIME_PROVIDERS.includes(provider))
}

export function defaultModelForProvider(provider: BrowserShellRuntimeProvider): string {
  return RUNTIME_PROVIDER_DATA[provider].defaultModel
}

export function defaultModelForPiInferenceProvider(provider: PiInferenceProviderId): string {
  return defaultRuntimeModelForPiInferenceProvider(provider)
}

export function modelForDefaultPiInferenceProvider(
  model: string | null | undefined,
  provider: PiInferenceProviderId,
): string {
  return runtimeModelForDefaultPiInferenceProvider(model, provider)
}

export function modelsForProvider(provider: BrowserShellRuntimeProvider): RuntimeProviderModel[] {
  return RUNTIME_PROVIDER_DATA[provider].models
}

export function modelsForPiInferenceProvider(provider: PiInferenceProviderId): RuntimeProviderModel[] {
  return getPiRuntimeModelsForProvider(provider).map((model) => ({
    id: model.runtimeModelId,
    label: model.label,
    description: model.description,
    thinking: model.thinking,
    supportedThinkingLevels: model.supportedThinkingLevels,
    supportsPrioritySpeed: model.supportsPrioritySpeed,
    rank: model.rank,
    provider: 'pi',
    disabled: model.disabled,
  }))
}

export function modelsForRuntimeModel(model: string): RuntimeProviderModel[] {
  const parsed = parsePiRuntimeModel(model)
  const providerModels = modelsForPiInferenceProvider(parsed.provider)
  return providerModels.length > 0 ? providerModels : modelsForProvider('pi')
}

export function applyRuntimeProviderModelsFromSettingsPreferences(
  preferences: Record<string, unknown> | null | undefined,
): void {
  applyPiRuntimeModelOverridesFromSettingsPreferences(preferences)
}

export function providerForDefaultChatAgent(agent: DefaultChatAgent): BrowserShellRuntimeProvider {
  return DEFAULT_CHAT_AGENT_PROVIDER[agent]
}
