import type {
  AgentHarnessRuntimeComposerControls,
  AgentHarnessRuntimeModelOption,
  AgentHarnessRuntimeProviderModelCatalog,
} from '../agent-runtime/harness-model-catalog.ts'
import { CLAUDE_CODE_SLASH_COMMANDS } from './claude-code-slash-commands.ts'
import {
  CLAUDE_CODE_CONFIG_CREDENTIAL_SOURCE,
  CLAUDE_CODE_DEFAULT_RUNTIME_MODEL_ID,
  CLAUDE_CODE_MODELS,
  CLAUDE_CODE_PROVIDER_ID,
  supportedIntelligenceLevelsForClaudeCodeRuntimeModel,
  supportsClaudeCodePrioritySpeedForRuntimeModel,
} from './claude-code-runtime.ts'

export const CLAUDE_CODE_COMPOSER_CONTROLS: AgentHarnessRuntimeComposerControls = {
  intelligence: true,
  speed: true,
}

export const CLAUDE_CODE_HARNESS_MODELS: readonly AgentHarnessRuntimeModelOption[] =
  CLAUDE_CODE_MODELS.map((model) => ({
    id: model.runtimeModelId,
    label: model.label,
    description: model.description,
    thinking: true,
    supportedThinkingLevels: [...supportedIntelligenceLevelsForClaudeCodeRuntimeModel(model.runtimeModelId)],
    supportsPrioritySpeed: supportsClaudeCodePrioritySpeedForRuntimeModel(model.runtimeModelId),
    ...(model.rank ? { rank: model.rank } : {}),
    credentialSource: CLAUDE_CODE_CONFIG_CREDENTIAL_SOURCE,
  }))

export function createClaudeCodeModelCatalog(
  preferences?: Record<string, unknown> | null,
): AgentHarnessRuntimeProviderModelCatalog {
  void preferences
  return {
    provider: CLAUDE_CODE_PROVIDER_ID,
    harnessId: 'claude-code',
    label: 'Claude Code',
    shortLabel: 'Claude',
    brand: 'claude',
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
    models: CLAUDE_CODE_HARNESS_MODELS,
  }
}
