import type {
  AgentHarnessRuntimeModelOption,
  AgentHarnessRuntimeProviderModelCatalog,
} from '../agent-runtime/harness-model-catalog.ts'
import {
  getPiRuntimeModelsForProvider,
  piRuntimeModelOverridesFromSettingsPreferences,
  type PiRuntimeModelOverridesByProvider,
} from '../pi/codex-models.ts'
import {
  getPiInferenceProviderDefinition,
  PI_AZURE_OPENAI_PROVIDER_ID,
  PI_OPENAI_API_PROVIDER_ID,
  PI_OPENAI_CODEX_PROVIDER_ID,
} from '../pi/inference-providers.ts'
import {
  codexBridgeRuntimeModelId,
  CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID,
  CODEX_BRIDGE_PROVIDER_ID,
  type CodexBridgeCredentialSource,
} from './codex-bridge-runtime.ts'

function codexModelDescription(
  credentialSource: CodexBridgeCredentialSource,
  fallback: string | undefined,
): string {
  if (credentialSource === PI_OPENAI_CODEX_PROVIDER_ID) {
    return fallback ?? 'Use bundled Codex app-server with the connected Codex account.'
  }
  if (credentialSource === PI_OPENAI_API_PROVIDER_ID) {
    return fallback
      ? `${fallback} Runs through bundled Codex app-server with the OpenAI API key lane.`
      : 'Run bundled Codex app-server with the OpenAI API key lane.'
  }
  return fallback
    ? `${fallback} Runs through bundled Codex app-server with the Azure OpenAI lane.`
    : 'Run bundled Codex app-server with an Azure OpenAI deployment lane.'
}

function labelForCredentialSource(
  credentialSource: CodexBridgeCredentialSource,
  label: string,
): string {
  if (credentialSource === PI_OPENAI_CODEX_PROVIDER_ID) return label
  return `${label} (${getPiInferenceProviderDefinition(credentialSource).shortLabel})`
}

function rankForCredentialSource(
  credentialSource: CodexBridgeCredentialSource,
  rank: string | undefined,
): string | undefined {
  if (credentialSource === PI_OPENAI_CODEX_PROVIDER_ID) return rank
  return getPiInferenceProviderDefinition(credentialSource).shortLabel
}

export function modelsForCodexBridgeCredentialSource(
  credentialSource: CodexBridgeCredentialSource,
  runtimeModelOverrides?: PiRuntimeModelOverridesByProvider | null,
): AgentHarnessRuntimeModelOption[] {
  const piModels = getPiRuntimeModelsForProvider(credentialSource, runtimeModelOverrides)
  if (credentialSource === PI_OPENAI_CODEX_PROVIDER_ID) {
    return [
      {
        id: CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID,
        label: 'GPT-5.5',
        description: codexModelDescription(credentialSource, 'Use Codex default model behavior.'),
        thinking: true,
        supportedThinkingLevels: ['minimal', 'low', 'medium', 'high', 'xhigh'],
        supportsPrioritySpeed: true,
        rank: 'Default',
        credentialSource,
      },
      ...piModels
        .filter((model) => model.modelId !== 'gpt-5.5')
        .slice(0, 8)
        .map((model) => ({
          id: codexBridgeRuntimeModelId(credentialSource, model.modelId),
          label: model.label,
          description: codexModelDescription(credentialSource, model.description),
          thinking: model.thinking,
          supportedThinkingLevels: model.supportedThinkingLevels,
          supportsPrioritySpeed: true,
          rank: model.rank,
          credentialSource,
          disabled: model.disabled,
        })),
    ]
  }

  return piModels.map((model) => ({
    id: codexBridgeRuntimeModelId(credentialSource, model.modelId),
    label: labelForCredentialSource(credentialSource, model.label),
    description: codexModelDescription(credentialSource, model.description),
    thinking: model.thinking,
    supportedThinkingLevels: model.supportedThinkingLevels,
    supportsPrioritySpeed: credentialSource === PI_OPENAI_API_PROVIDER_ID && model.supportsPrioritySpeed === true,
    rank: rankForCredentialSource(credentialSource, model.rank),
    credentialSource,
    disabled: model.disabled,
  }))
}

export function createCodexBridgeModelCatalog(
  preferences?: Record<string, unknown> | null,
): AgentHarnessRuntimeProviderModelCatalog {
  const runtimeModelOverrides = piRuntimeModelOverridesFromSettingsPreferences(preferences)
  const models = [
    ...modelsForCodexBridgeCredentialSource(PI_OPENAI_CODEX_PROVIDER_ID, runtimeModelOverrides),
    ...modelsForCodexBridgeCredentialSource(PI_OPENAI_API_PROVIDER_ID, runtimeModelOverrides),
    ...modelsForCodexBridgeCredentialSource(PI_AZURE_OPENAI_PROVIDER_ID, runtimeModelOverrides),
  ]

  return {
    provider: CODEX_BRIDGE_PROVIDER_ID,
    defaultModel: CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID,
    models,
  }
}
