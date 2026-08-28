import type {
  AgentHarnessRuntimeComposerControls,
  AgentHarnessRuntimeModelOption,
  AgentHarnessRuntimePermissionCapabilities,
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

/**
 * @cursor/sdk (≤1.0.23) exposes no interactive approval round-trip: tool
 * escalations under auto-review are denied headlessly with "Local SDK runs
 * cannot request interactive approval", never surfaced as a prompt. 'Ask
 * every time' therefore cannot be honored — the selector renders it disabled
 * until the SDK ships an embedder approval callback.
 */
export const CURSOR_AGENT_PERMISSION_CAPABILITIES: AgentHarnessRuntimePermissionCapabilities = {
  unsupportedModes: ['ask'],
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

/**
 * Frontier picks pinned to the top level of the Cursor group in the composer
 * model menu ('Featured' rank renders beside the 'Default' Composer row;
 * everything else goes under "More Models").
 */
const CURSOR_AGENT_FEATURED_MODEL_IDS: ReadonlySet<string> = new Set([
  cursorAgentRuntimeModelId('claude-fable-5'),
  cursorAgentRuntimeModelId('claude-opus-4-8'),
  cursorAgentRuntimeModelId('gpt-5.5'),
])

function bareCursorModelId(id: string): string {
  const slashIndex = id.indexOf('/')
  return slashIndex >= 0 ? id.slice(slashIndex + 1) : id
}

/**
 * Family bucket for ordering the Cursor account catalog: Cursor's house
 * models first ("Cursor Grok" is Cursor-branded), then Anthropic, OpenAI,
 * Google, and everything else in upstream order.
 */
function cursorModelFamilyOrder(id: string): number {
  const bare = bareCursorModelId(id)
  if (bare === 'default' || bare === 'auto' || bare.startsWith('composer') || bare.startsWith('grok')) return 0
  if (bare.startsWith('claude-')) return 1
  if (bare.startsWith('gpt-') || bare.includes('codex')) return 2
  if (bare.startsWith('gemini-')) return 3
  return 4
}

/**
 * Curate the account catalog for display: rank the pinned rows (Composer as
 * 'Default', the featured frontier picks as 'Featured') and group the rest by
 * provider family, preserving Cursor's upstream order within each family.
 * Runs on the read path so already-cached catalogs are curated too.
 */
export function curateCursorAgentModelOptions(
  models: readonly AgentHarnessRuntimeModelOption[],
): AgentHarnessRuntimeModelOption[] {
  const ranked = models.map((model) => {
    const { rank: _rank, ...rest } = model
    if (model.id === CURSOR_AGENT_DEFAULT_RUNTIME_MODEL_ID) return { ...rest, rank: 'Default' }
    if (CURSOR_AGENT_FEATURED_MODEL_IDS.has(model.id)) return { ...rest, rank: 'Featured' }
    return rest
  })
  return ranked
    .map((model, index) => ({ model, index }))
    .sort((a, b) =>
      cursorModelFamilyOrder(a.model.id) - cursorModelFamilyOrder(b.model.id) || a.index - b.index,
    )
    .map((entry) => entry.model)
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
          brand: 'cursor',
          defaultModel: typed.defaultModel,
          chatModes: ['agent', 'plan'],
          composerControls: CURSOR_AGENT_COMPOSER_CONTROLS,
          capabilities: {
            images: true,
            attachments: true,
            pdfs: true,
            skills: true,
          },
          permissions: CURSOR_AGENT_PERMISSION_CAPABILITIES,
          models: curateCursorAgentModelOptions(
            typed.models.map((model) => withoutCursorTuningControls(model)),
          ),
        }
      }
    }
  }

  return {
    provider: CURSOR_AGENT_PROVIDER_ID,
    harnessId: 'cursor',
    label: 'Cursor',
    shortLabel: 'Cursor',
    credentialSource: CURSOR_AGENT_API_KEY_CREDENTIAL_SOURCE,
    brand: 'cursor',
    defaultModel: CURSOR_AGENT_DEFAULT_RUNTIME_MODEL_ID,
    chatModes: ['agent', 'plan'],
    composerControls: CURSOR_AGENT_COMPOSER_CONTROLS,
    capabilities: {
      images: true,
      attachments: true,
      pdfs: true,
      skills: true,
    },
    permissions: CURSOR_AGENT_PERMISSION_CAPABILITIES,
    models: CURSOR_AGENT_FALLBACK_MODELS,
  }
}
