import type {
  AgentHarnessRuntimeComposerControls,
  AgentHarnessRuntimeModelOption,
  AgentHarnessRuntimeProviderModelCatalog,
} from '../agent-runtime/harness-model-catalog.ts'
import { AGENT_HARNESS_MODEL_CATALOG_SCHEMA_VERSION } from '../agent-runtime/harness-model-catalog.ts'
import { CLAUDE_CODE_SLASH_COMMANDS } from './claude-code-slash-commands.ts'
import {
  CLAUDE_CODE_API_KEY_CREDENTIAL_SOURCE,
  CLAUDE_CODE_DEFAULT_CREDENTIAL_SOURCE,
  CLAUDE_CODE_NATIVE_CONFIG_CREDENTIAL_SOURCE,
  CLAUDE_CODE_DEFAULT_RUNTIME_MODEL_ID,
  CLAUDE_CODE_MODELS,
  CLAUDE_CODE_PROVIDER_ID,
  supportedIntelligenceLevelsForClaudeCodeRuntimeModel,
  supportsClaudeCodePrioritySpeedForRuntimeModel,
} from './claude-code-runtime.ts'

function recordFromUnknown(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

export function claudeCodeCredentialSourceForPreferences(
  preferences?: Record<string, unknown> | null,
) {
  const lanes = recordFromUnknown(preferences?.agentHarnessActiveSetupLanes)
  const lane = lanes?.['claude-code']
  if (lane === 'claude-api-key') return CLAUDE_CODE_API_KEY_CREDENTIAL_SOURCE
  return CLAUDE_CODE_NATIVE_CONFIG_CREDENTIAL_SOURCE
}

export const CLAUDE_CODE_COMPOSER_CONTROLS: AgentHarnessRuntimeComposerControls = {
  intelligence: true,
  speed: true,
}

export const CLAUDE_CODE_HARNESS_MODELS: readonly AgentHarnessRuntimeModelOption[] =
  CLAUDE_CODE_MODELS.map((model) => ({
    id: model.runtimeModelId,
    runtimeModelId: model.sdkModel,
    providerModelId: model.modelId,
    canonicalModelId: model.canonicalModelId,
    resolvedModelId: model.sdkModel,
    alias: false,
    label: model.label,
    description: model.description,
    thinking: true,
    supportedThinkingLevels: [...supportedIntelligenceLevelsForClaudeCodeRuntimeModel(model.runtimeModelId)],
    supportsPrioritySpeed: supportsClaudeCodePrioritySpeedForRuntimeModel(model.runtimeModelId),
    ...(model.rank ? { rank: model.rank } : {}),
    providerDefault: model.runtimeModelId === CLAUDE_CODE_DEFAULT_RUNTIME_MODEL_ID,
    available: true,
    credentialSource: CLAUDE_CODE_DEFAULT_CREDENTIAL_SOURCE,
  }))

export function createClaudeCodeModelCatalog(
  preferences?: Record<string, unknown> | null,
): AgentHarnessRuntimeProviderModelCatalog {
  const credentialSource = claudeCodeCredentialSourceForPreferences(preferences)
  const requiresProviderDiscovery = credentialSource === CLAUDE_CODE_API_KEY_CREDENTIAL_SOURCE
  return {
    schemaVersion: AGENT_HARNESS_MODEL_CATALOG_SCHEMA_VERSION,
    provider: CLAUDE_CODE_PROVIDER_ID,
    harnessId: 'claude-code',
    label: 'Claude Code',
    shortLabel: 'Claude',
    brand: 'claude',
    credentialSource,
    providerDefaultModel: CLAUDE_CODE_DEFAULT_RUNTIME_MODEL_ID,
    defaultModel: CLAUDE_CODE_DEFAULT_RUNTIME_MODEL_ID,
    chatModes: ['agent', 'plan'],
    composerControls: CLAUDE_CODE_COMPOSER_CONTROLS,
    capabilities: {
      images: true,
      attachments: true,
      pdfs: true,
      mcp: true,
      skills: true,
    },
    commands: CLAUDE_CODE_SLASH_COMMANDS,
    models: CLAUDE_CODE_HARNESS_MODELS.map((model) => ({
      ...model,
      credentialSource,
      ...(requiresProviderDiscovery ? { available: false } : {}),
    })),
  }
}
