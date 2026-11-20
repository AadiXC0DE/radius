import type {
  AgentHarnessRuntimeComposerControls,
  AgentHarnessRuntimeModelOption,
  AgentHarnessRuntimeProviderModelCatalog,
} from '../agent-runtime/harness-model-catalog.ts'
import { AGENT_HARNESS_MODEL_CATALOG_SCHEMA_VERSION } from '../agent-runtime/harness-model-catalog.ts'
import {
  CODEX_BRIDGE_API_KEY_CREDENTIAL_SOURCE,
  CODEX_BRIDGE_ASTRA_MODEL_ID,
  CODEX_BRIDGE_ASTRA_6_2_MODEL_ID,
  CODEX_BRIDGE_SOL_6_2_MODEL_ID,
  CODEX_BRIDGE_CHATGPT_CREDENTIAL_SOURCE,
  CODEX_BRIDGE_CONFIG_CREDENTIAL_SOURCE,
  CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID,
  CODEX_BRIDGE_PROVIDER_ID,
  CODEX_BRIDGE_SOL_MODEL_ID,
  CODEX_BRIDGE_TERRA_MODEL_ID,
  CODEX_BRIDGE_LUNA_MODEL_ID,
  codexBridgeRuntimeModelId,
  supportedIntelligenceLevelsForCodexBridgeRuntimeModel,
} from './codex-bridge-runtime.ts'

function recordFromUnknown(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

export function codexCredentialSourceForPreferences(preferences?: Record<string, unknown> | null) {
  const activeSetupLanes = recordFromUnknown(preferences?.agentHarnessActiveSetupLanes)
  const lane = activeSetupLanes?.codex
  if (lane === 'codex-api-key') return CODEX_BRIDGE_API_KEY_CREDENTIAL_SOURCE
  return CODEX_BRIDGE_CONFIG_CREDENTIAL_SOURCE
}

export const CODEX_BRIDGE_COMPOSER_CONTROLS: AgentHarnessRuntimeComposerControls = {
  intelligence: true,
  speed: true,
}

function codexModelIdentity(modelId: string) {
  return {
    id: codexBridgeRuntimeModelId(modelId),
    runtimeModelId: modelId,
    providerModelId: modelId,
    canonicalModelId: modelId,
    alias: false,
    available: true,
  }
}

export const CODEX_BRIDGE_HARNESS_MODELS: readonly AgentHarnessRuntimeModelOption[] = [
  {
    ...codexModelIdentity(CODEX_BRIDGE_SOL_6_2_MODEL_ID),
    label: 'GPT-6.2 Sol',
    description: 'Use GPT-6.2 Sol through the Codex app-server.',
    thinking: true,
    supportedThinkingLevels: [...supportedIntelligenceLevelsForCodexBridgeRuntimeModel(
      codexBridgeRuntimeModelId(CODEX_BRIDGE_SOL_6_2_MODEL_ID),
    )],
    supportsPrioritySpeed: true,
    rank: 'Default',
    providerDefault: true,
    credentialSource: CODEX_BRIDGE_CHATGPT_CREDENTIAL_SOURCE,
  },
  {
    ...codexModelIdentity(CODEX_BRIDGE_ASTRA_6_2_MODEL_ID),
    label: 'GPT-6.2 Astra',
    description: 'Use GPT-6.2 Astra through the Codex app-server.',
    thinking: true,
    supportedThinkingLevels: [...supportedIntelligenceLevelsForCodexBridgeRuntimeModel(
      codexBridgeRuntimeModelId(CODEX_BRIDGE_ASTRA_6_2_MODEL_ID),
    )],
    supportsPrioritySpeed: true,
    credentialSource: CODEX_BRIDGE_CHATGPT_CREDENTIAL_SOURCE,
  },
  {
    ...codexModelIdentity(CODEX_BRIDGE_TERRA_MODEL_ID),
    label: 'GPT-6.1 Terra',
    description: 'Use GPT-6.1 Terra through the Codex app-server.',
    thinking: true,
    supportedThinkingLevels: [...supportedIntelligenceLevelsForCodexBridgeRuntimeModel(
      codexBridgeRuntimeModelId(CODEX_BRIDGE_TERRA_MODEL_ID),
    )],
    supportsPrioritySpeed: true,
    credentialSource: CODEX_BRIDGE_CHATGPT_CREDENTIAL_SOURCE,
  },
  {
    ...codexModelIdentity(CODEX_BRIDGE_ASTRA_MODEL_ID),
    label: 'GPT-6 Astra',
    description: 'Use GPT-6 Astra through the Codex app-server.',
    thinking: true,
    supportedThinkingLevels: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
    supportsPrioritySpeed: true,
    credentialSource: CODEX_BRIDGE_CHATGPT_CREDENTIAL_SOURCE,
  },
  {
    ...codexModelIdentity(CODEX_BRIDGE_SOL_MODEL_ID),
    label: 'GPT-6.1 Sol',
    description: 'Use GPT-6.1 Sol through the Codex app-server.',
    thinking: true,
    supportedThinkingLevels: [...supportedIntelligenceLevelsForCodexBridgeRuntimeModel(
      codexBridgeRuntimeModelId(CODEX_BRIDGE_SOL_MODEL_ID),
    )],
    supportsPrioritySpeed: true,
    credentialSource: CODEX_BRIDGE_CHATGPT_CREDENTIAL_SOURCE,
  },
  {
    ...codexModelIdentity(CODEX_BRIDGE_LUNA_MODEL_ID),
    label: 'GPT-6 Luna',
    description: 'Use GPT-6 Luna through the Codex app-server.',
    thinking: true,
    supportedThinkingLevels: [...supportedIntelligenceLevelsForCodexBridgeRuntimeModel(
      codexBridgeRuntimeModelId(CODEX_BRIDGE_LUNA_MODEL_ID),
    )],
    supportsPrioritySpeed: true,
    credentialSource: CODEX_BRIDGE_CHATGPT_CREDENTIAL_SOURCE,
  },
  {
    ...codexModelIdentity('gpt-5.6-sol'),
    label: 'GPT-5.6 Sol',
    description: 'Use GPT-5.6 Sol through the Codex app-server.',
    thinking: true,
    supportedThinkingLevels: ['off', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
    supportsPrioritySpeed: true,
    credentialSource: CODEX_BRIDGE_CHATGPT_CREDENTIAL_SOURCE,
  },
  {
    ...codexModelIdentity('gpt-5.6-terra'),
    label: 'GPT-5.6 Terra',
    description: 'Use GPT-5.6 Terra through the Codex app-server.',
    thinking: true,
    supportedThinkingLevels: ['off', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
    supportsPrioritySpeed: true,
    credentialSource: CODEX_BRIDGE_CHATGPT_CREDENTIAL_SOURCE,
  },
  {
    ...codexModelIdentity('gpt-5.6-luna'),
    label: 'GPT-5.6 Luna',
    description: 'Use GPT-5.6 Luna through the Codex app-server.',
    thinking: true,
    supportedThinkingLevels: ['off', 'low', 'medium', 'high', 'xhigh', 'max'],
    supportsPrioritySpeed: true,
    credentialSource: CODEX_BRIDGE_CHATGPT_CREDENTIAL_SOURCE,
  },
  {
    ...codexModelIdentity('gpt-5.5'),
    label: 'GPT-5.5',
    description: 'Use GPT-5.5 through the Codex app-server.',
    thinking: true,
    supportedThinkingLevels: ['off', 'low', 'medium', 'high', 'xhigh'],
    supportsPrioritySpeed: true,
    credentialSource: CODEX_BRIDGE_CHATGPT_CREDENTIAL_SOURCE,
  },
  {
    ...codexModelIdentity('gpt-5.4'),
    label: 'GPT-5.4',
    description: 'Use GPT-5.4 through the Codex app-server.',
    thinking: true,
    supportedThinkingLevels: ['off', 'low', 'medium', 'high', 'xhigh'],
    supportsPrioritySpeed: true,
    credentialSource: CODEX_BRIDGE_CHATGPT_CREDENTIAL_SOURCE,
  },
  {
    ...codexModelIdentity('gpt-5.4-mini'),
    label: 'GPT-5.4 Mini',
    description: 'Use GPT-5.4 Mini through the Codex app-server.',
    thinking: true,
    supportedThinkingLevels: ['off', 'low', 'medium', 'high', 'xhigh'],
    supportsPrioritySpeed: false,
    credentialSource: CODEX_BRIDGE_CHATGPT_CREDENTIAL_SOURCE,
  },
  {
    ...codexModelIdentity('gpt-5.3-codex'),
    label: 'GPT-5.3 Codex',
    description: 'Use GPT-5.3 Codex through the Codex app-server.',
    thinking: true,
    supportedThinkingLevels: ['off', 'low', 'medium', 'high', 'xhigh'],
    supportsPrioritySpeed: false,
    credentialSource: CODEX_BRIDGE_CHATGPT_CREDENTIAL_SOURCE,
  },
  {
    ...codexModelIdentity('gpt-5.2'),
    label: 'GPT-5.2',
    description: 'Use GPT-5.2 through the Codex app-server.',
    thinking: true,
    supportedThinkingLevels: ['off', 'low', 'medium', 'high', 'xhigh'],
    supportsPrioritySpeed: false,
    credentialSource: CODEX_BRIDGE_CHATGPT_CREDENTIAL_SOURCE,
  },
]

export function createCodexBridgeModelCatalog(
  preferences?: Record<string, unknown> | null,
): AgentHarnessRuntimeProviderModelCatalog {
  const credentialSource = codexCredentialSourceForPreferences(preferences)
  return {
    schemaVersion: AGENT_HARNESS_MODEL_CATALOG_SCHEMA_VERSION,
    provider: CODEX_BRIDGE_PROVIDER_ID,
    harnessId: 'codex',
    label: 'Codex',
    shortLabel: 'Codex',
    brand: 'openai',
    credentialSource,
    providerDefaultModel: CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID,
    defaultModel: CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID,
    chatModes: ['agent', 'plan'],
    composerControls: CODEX_BRIDGE_COMPOSER_CONTROLS,
    capabilities: {
      images: true,
      attachments: true,
      pdfs: true,
      mcp: true,
      skills: true,
    },
    models: CODEX_BRIDGE_HARNESS_MODELS.map((model) => ({ ...model, credentialSource })),
  }
}
