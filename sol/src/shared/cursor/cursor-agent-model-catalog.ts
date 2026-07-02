import type {
  AgentHarnessRuntimeComposerControls,
  AgentHarnessRuntimeModelOption,
  AgentHarnessRuntimeProviderModelCatalog,
} from '../agent-runtime/harness-model-catalog.ts'
import {
  CURSOR_AGENT_API_KEY_CREDENTIAL_SOURCE,
  CURSOR_AGENT_DEFAULT_RUNTIME_MODEL_ID,
  CURSOR_AGENT_PROVIDER_ID,
  cursorAgentRuntimeModelId,
} from './cursor-agent-runtime.ts'

export const CURSOR_AGENT_COMPOSER_CONTROLS: AgentHarnessRuntimeComposerControls = {
  intelligence: false,
  speed: false,
}

export const CURSOR_AGENT_FALLBACK_MODELS: readonly AgentHarnessRuntimeModelOption[] = [
  {
    id: cursorAgentRuntimeModelId('composer-2.5'),
    label: 'Composer 2.5',
    description: 'Use Cursor Composer through the local Cursor Agent SDK harness.',
    supportsPrioritySpeed: false,
    rank: 'Default',
    credentialSource: CURSOR_AGENT_API_KEY_CREDENTIAL_SOURCE,
  },
  {
    id: cursorAgentRuntimeModelId('auto'),
    label: 'Auto',
    description: 'Let Cursor choose the model for this run.',
    supportsPrioritySpeed: false,
    credentialSource: CURSOR_AGENT_API_KEY_CREDENTIAL_SOURCE,
  },
]

function withoutCursorTuningControls(
  model: AgentHarnessRuntimeModelOption,
): AgentHarnessRuntimeModelOption {
  const {
    thinking: _thinking,
    supportedThinkingLevels: _supportedThinkingLevels,
    supportsPrioritySpeed: _supportsPrioritySpeed,
    ...rest
  } = model
  return {
    ...rest,
    supportsPrioritySpeed: false,
    credentialSource: CURSOR_AGENT_API_KEY_CREDENTIAL_SOURCE,
  }
}

export function createCursorAgentModelCatalog(
  preferences?: Record<string, unknown> | null,
): AgentHarnessRuntimeProviderModelCatalog {
  const catalog = preferences?.agentHarnessModelCatalogs
  if (catalog && typeof catalog === 'object' && !Array.isArray(catalog)) {
    const cursorCatalog = (catalog as Record<string, unknown>)[CURSOR_AGENT_PROVIDER_ID]
    if (cursorCatalog && typeof cursorCatalog === 'object' && !Array.isArray(cursorCatalog)) {
      const typed = cursorCatalog as Partial<AgentHarnessRuntimeProviderModelCatalog>
      if (
        typed.provider === CURSOR_AGENT_PROVIDER_ID &&
        typeof typed.defaultModel === 'string' &&
        Array.isArray(typed.models) &&
        typed.models.length > 0
      ) {
        return {
          provider: CURSOR_AGENT_PROVIDER_ID,
          harnessId: 'cursor',
          label: 'Cursor',
          shortLabel: 'Cursor',
          defaultModel: typed.defaultModel,
          chatModes: ['agent', 'plan'],
          composerControls: CURSOR_AGENT_COMPOSER_CONTROLS,
          capabilities: {
            images: true,
            attachments: true,
            pdfs: true,
          },
          models: typed.models.map((model) => withoutCursorTuningControls(model)),
        }
      }
    }
  }

  return {
    provider: CURSOR_AGENT_PROVIDER_ID,
    harnessId: 'cursor',
    label: 'Cursor',
    shortLabel: 'Cursor',
    defaultModel: CURSOR_AGENT_DEFAULT_RUNTIME_MODEL_ID,
    chatModes: ['agent', 'plan'],
    composerControls: CURSOR_AGENT_COMPOSER_CONTROLS,
    capabilities: {
      images: true,
      attachments: true,
      pdfs: true,
    },
    models: CURSOR_AGENT_FALLBACK_MODELS,
  }
}
