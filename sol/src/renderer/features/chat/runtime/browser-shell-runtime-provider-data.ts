import type { DefaultChatAgent } from '@shared/settings/contracts'
import {
  applyPiRuntimeModelOverridesFromSettingsPreferences,
  clampPiCodexIntelligenceLevelForRuntimeModel,
  clampPiCodexSpeedForRuntimeModel,
  defaultRuntimeModelForPiInferenceProvider,
  getPiRuntimeModelsForProvider,
  intelligenceOptionsForPiRuntimeModel,
  PI_CODEX_DEFAULT_RUNTIME_MODEL_ID,
  parsePiRuntimeModel,
  runtimeModelForDefaultPiInferenceProvider,
  shouldShowPiIntelligenceControl,
  speedOptionsForPiRuntimeModel,
} from '@shared/pi/codex-models'
import {
  PI_DEFAULT_INFERENCE_PROVIDER_ID,
  type PiInferenceProviderId,
} from '@shared/pi/inference-providers'
import type { BrowserShellRuntimeProvider } from '@shared/chat/contracts'
import {
  clampCodexBridgeIntelligenceLevelForRuntimeModel,
  clampCodexBridgeSpeedForRuntimeModel,
  CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID,
  CODEX_BRIDGE_PROVIDER_ID,
  intelligenceOptionsForCodexBridgeRuntimeModel,
  isCodexBridgeRuntimeModel,
  shouldShowCodexBridgeIntelligenceControl,
  speedOptionsForCodexBridgeRuntimeModel,
  type CodexBridgeCredentialSource,
} from '@shared/codex/codex-bridge-runtime'
import {
  createCodexBridgeModelCatalog,
  modelsForCodexBridgeCredentialSource as catalogModelsForCodexBridgeCredentialSource,
} from '@shared/codex/codex-bridge-model-catalog'
import {
  agentHarnessModelCatalogsFromSettingsPreferences,
  type AgentHarnessModelCatalogsByProvider,
  type AgentHarnessRuntimeProviderModelCatalog,
} from '@shared/agent-runtime/harness-model-catalog'

export type RuntimeProviderModel = {
  id: string
  label: string
  description?: string
  thinking?: boolean
  supportedThinkingLevels?: readonly string[]
  supportsPrioritySpeed?: boolean
  rank?: string
  provider?: string
  credentialSource?: string
  disabled?: boolean
}

export type RuntimeProviderModelGroup = {
  id: string
  provider: BrowserShellRuntimeProvider
  credentialSource?: string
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

export const DEFAULT_AGENT_RUNTIME_PROVIDER: BrowserShellRuntimeProvider = CODEX_BRIDGE_PROVIDER_ID

export const RUNTIME_PROVIDER_DATA: Record<BrowserShellRuntimeProvider, RuntimeProviderDataEntry> = {
  pi: {
    label: 'Internal runtime',
    shortLabel: 'Runtime',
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
    models: [],
  },
}

export const ENABLED_RUNTIME_PROVIDERS: readonly BrowserShellRuntimeProvider[] = [
  CODEX_BRIDGE_PROVIDER_ID,
]

const DEFAULT_AGENT_HARNESS_MODEL_CATALOGS: AgentHarnessModelCatalogsByProvider = {
  [CODEX_BRIDGE_PROVIDER_ID]: createCodexBridgeModelCatalog(),
}
let agentHarnessModelCatalogs: AgentHarnessModelCatalogsByProvider = DEFAULT_AGENT_HARNESS_MODEL_CATALOGS

const DEFAULT_CHAT_AGENT_PROVIDER: Record<DefaultChatAgent, BrowserShellRuntimeProvider> = {
  Pi: DEFAULT_AGENT_RUNTIME_PROVIDER,
}

export function isRuntimeProvider(value: string): value is BrowserShellRuntimeProvider {
  return value in RUNTIME_PROVIDER_DATA
}

export function isEnabledRuntimeProvider(provider?: BrowserShellRuntimeProvider): provider is BrowserShellRuntimeProvider {
  return Boolean(provider && ENABLED_RUNTIME_PROVIDERS.includes(provider))
}

function modelCatalogForProvider(
  provider: BrowserShellRuntimeProvider,
): AgentHarnessRuntimeProviderModelCatalog | undefined {
  return agentHarnessModelCatalogs[provider] ?? DEFAULT_AGENT_HARNESS_MODEL_CATALOGS[provider]
}

function modelsFromCatalog(provider: BrowserShellRuntimeProvider): RuntimeProviderModel[] | null {
  const catalog = modelCatalogForProvider(provider)
  if (!catalog) return null
  return catalog.models.map((model) => ({
    ...model,
    provider,
  }))
}

export function defaultModelForProvider(provider: BrowserShellRuntimeProvider): string {
  return modelCatalogForProvider(provider)?.defaultModel ?? RUNTIME_PROVIDER_DATA[provider].defaultModel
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
  const catalogModels = modelsFromCatalog(provider)
  if (catalogModels) return catalogModels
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

export function modelsForCodexBridgeCredentialSource(
  credentialSource: CodexBridgeCredentialSource,
): RuntimeProviderModel[] {
  return catalogModelsForCodexBridgeCredentialSource(credentialSource).map((model) => ({
    ...model,
    provider: CODEX_BRIDGE_PROVIDER_ID,
  }))
}

export function modelsForRuntimeModel(model: string): RuntimeProviderModel[] {
  if (isCodexBridgeRuntimeModel(model)) {
    return modelsForProvider(CODEX_BRIDGE_PROVIDER_ID)
  }
  const parsed = parsePiRuntimeModel(model)
  const providerModels = modelsForPiInferenceProvider(parsed.provider)
  return providerModels.length > 0 ? providerModels : modelsForProvider('pi')
}

export function runtimeModelGroupsForModel(model: string): RuntimeProviderModelGroup[] {
  void model
  return ENABLED_RUNTIME_PROVIDERS.map((provider) => {
    const providerData = RUNTIME_PROVIDER_DATA[provider]
    return {
      id: provider,
      provider,
      label: providerData.label,
      shortLabel: providerData.shortLabel,
      options: modelsForProvider(provider),
    }
  }).filter((group) => group.options.length > 0)
}

export function applyRuntimeProviderModelsFromSettingsPreferences(
  preferences: Record<string, unknown> | null | undefined,
): void {
  applyPiRuntimeModelOverridesFromSettingsPreferences(preferences)
  agentHarnessModelCatalogs = {
    ...DEFAULT_AGENT_HARNESS_MODEL_CATALOGS,
    ...agentHarnessModelCatalogsFromSettingsPreferences(preferences),
  }
}

export function providerForDefaultChatAgent(agent: DefaultChatAgent): BrowserShellRuntimeProvider {
  return DEFAULT_CHAT_AGENT_PROVIDER[agent]
}

export function intelligenceOptionsForRuntimeModel(model: string) {
  return isCodexBridgeRuntimeModel(model)
    ? intelligenceOptionsForCodexBridgeRuntimeModel(model)
    : intelligenceOptionsForPiRuntimeModel(model)
}

export function shouldShowIntelligenceControlForRuntimeModel(model: string): boolean {
  return isCodexBridgeRuntimeModel(model)
    ? shouldShowCodexBridgeIntelligenceControl(model)
    : shouldShowPiIntelligenceControl(model)
}

export function speedOptionsForRuntimeModel(model: string) {
  return isCodexBridgeRuntimeModel(model)
    ? speedOptionsForCodexBridgeRuntimeModel(model)
    : speedOptionsForPiRuntimeModel(model)
}

export function clampRuntimeIntelligenceLevelForRuntimeModel(
  model: string | null | undefined,
  level?: string | null,
) {
  return isCodexBridgeRuntimeModel(model)
    ? clampCodexBridgeIntelligenceLevelForRuntimeModel(model, level)
    : clampPiCodexIntelligenceLevelForRuntimeModel(model, level)
}

export function clampRuntimeSpeedForRuntimeModel(
  model: string | null | undefined,
  speed?: string | null,
) {
  return isCodexBridgeRuntimeModel(model)
    ? clampCodexBridgeSpeedForRuntimeModel(model, speed)
    : clampPiCodexSpeedForRuntimeModel(model, speed)
}
