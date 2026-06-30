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
  getPiInferenceProviderDefinition,
  PI_DEFAULT_INFERENCE_PROVIDER_ID,
  type PiInferenceProviderId,
} from '@shared/pi/inference-providers'
import type { BrowserShellRuntimeProvider } from '@shared/chat/contracts'
import {
  CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID,
  CODEX_BRIDGE_PROVIDER_ID,
  isCodexBridgeRuntimeModel,
} from '@shared/codex/codex-bridge-runtime'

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

export type RuntimeProviderModelGroup = {
  id: BrowserShellRuntimeProvider
  label: string
  shortLabel: string
  options: RuntimeProviderModel[]
}

export type RuntimeProviderDataEntry = {
  label: string
  shortLabel: string
  defaultModel: string
  models: RuntimeProviderModel[]
}

export const RUNTIME_PROVIDER_DATA: Record<BrowserShellRuntimeProvider, RuntimeProviderDataEntry> = {
  pi: {
    label: 'Default provider',
    shortLabel: 'Default',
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
  [CODEX_BRIDGE_PROVIDER_ID]: {
    label: 'Codex',
    shortLabel: 'Codex',
    defaultModel: CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID,
    models: [
      {
        id: CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID,
        label: 'GPT-5.5',
        description: 'Use real bundled Codex through the app-server with Codex default model behavior.',
        thinking: true,
        rank: 'Default',
        provider: CODEX_BRIDGE_PROVIDER_ID,
      },
      {
        id: `${CODEX_BRIDGE_PROVIDER_ID}/gpt-5.4`,
        label: 'GPT-5.4',
        description: 'Use real bundled Codex through the app-server with GPT-5.4.',
        thinking: true,
        provider: CODEX_BRIDGE_PROVIDER_ID,
      },
    ],
  },
}

export const ENABLED_RUNTIME_PROVIDERS: readonly BrowserShellRuntimeProvider[] = [
  'pi',
  CODEX_BRIDGE_PROVIDER_ID,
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
  if (isCodexBridgeRuntimeModel(model)) return modelsForProvider(CODEX_BRIDGE_PROVIDER_ID)
  const parsed = parsePiRuntimeModel(model)
  const providerModels = modelsForPiInferenceProvider(parsed.provider)
  return providerModels.length > 0 ? providerModels : modelsForProvider('pi')
}

export function runtimeModelGroupsForModel(model: string): RuntimeProviderModelGroup[] {
  const piProvider = isCodexBridgeRuntimeModel(model)
    ? PI_DEFAULT_INFERENCE_PROVIDER_ID
    : parsePiRuntimeModel(model).provider
  const piProviderDefinition = getPiInferenceProviderDefinition(piProvider)
  const piModels = isCodexBridgeRuntimeModel(model)
    ? modelsForPiInferenceProvider(piProvider)
    : modelsForRuntimeModel(model)

  return ENABLED_RUNTIME_PROVIDERS.map((provider) => {
    const providerData = RUNTIME_PROVIDER_DATA[provider]
    return {
      id: provider,
      label: provider === 'pi' ? piProviderDefinition.label : providerData.label,
      shortLabel: provider === 'pi' ? piProviderDefinition.shortLabel : providerData.shortLabel,
      options: provider === 'pi' ? piModels : providerData.models,
    }
  }).filter((group) => group.options.length > 0)
}

export function applyRuntimeProviderModelsFromSettingsPreferences(
  preferences: Record<string, unknown> | null | undefined,
): void {
  applyPiRuntimeModelOverridesFromSettingsPreferences(preferences)
}

export function providerForDefaultChatAgent(agent: DefaultChatAgent): BrowserShellRuntimeProvider {
  return DEFAULT_CHAT_AGENT_PROVIDER[agent]
}
