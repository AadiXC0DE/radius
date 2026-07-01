import type {
  AgentHarnessRuntimeModelOption,
  AgentHarnessRuntimeProviderModelCatalog,
} from '../agent-runtime/harness-model-catalog.ts'
import {
  CLAUDE_CODE_CONFIG_CREDENTIAL_SOURCE,
  CLAUDE_CODE_DEFAULT_RUNTIME_MODEL_ID,
  CLAUDE_CODE_MODELS,
  CLAUDE_CODE_PROVIDER_ID,
} from './claude-code-runtime.ts'

export const CLAUDE_CODE_HARNESS_MODELS: readonly AgentHarnessRuntimeModelOption[] =
  CLAUDE_CODE_MODELS.map((model) => ({
    id: model.runtimeModelId,
    label: model.label,
    description: model.description,
    thinking: true,
    supportedThinkingLevels: ['off', 'low', 'medium', 'high', 'xhigh'],
    supportsPrioritySpeed: false,
    ...(model.rank ? { rank: model.rank } : {}),
    credentialSource: CLAUDE_CODE_CONFIG_CREDENTIAL_SOURCE,
  }))

export function createClaudeCodeModelCatalog(
  preferences?: Record<string, unknown> | null,
): AgentHarnessRuntimeProviderModelCatalog {
  void preferences
  return {
    provider: CLAUDE_CODE_PROVIDER_ID,
    defaultModel: CLAUDE_CODE_DEFAULT_RUNTIME_MODEL_ID,
    models: CLAUDE_CODE_HARNESS_MODELS,
  }
}
