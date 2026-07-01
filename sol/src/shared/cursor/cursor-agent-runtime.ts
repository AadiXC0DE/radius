import {
  PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL,
  PI_CODEX_DEFAULT_SPEED,
  parsePiCodexIntelligenceLevel,
  parsePiCodexSpeed,
  type PiCodexIntelligenceLevel,
  type PiCodexSpeed,
  type PiCodexSpeedOption,
} from '../pi/codex-runtime-settings.ts'

export const CURSOR_AGENT_PROVIDER_ID = 'cursor' as const
export const CURSOR_AGENT_DEFAULT_MODEL_ID = 'composer-2.5' as const
export const CURSOR_AGENT_DEFAULT_RUNTIME_MODEL_ID =
  `${CURSOR_AGENT_PROVIDER_ID}/${CURSOR_AGENT_DEFAULT_MODEL_ID}` as const
export const CURSOR_AGENT_API_KEY_CREDENTIAL_SOURCE = 'cursor-api-key' as const

const CURSOR_AGENT_RUNTIME_MODEL_PREFIX = `${CURSOR_AGENT_PROVIDER_ID}/`

export interface ParsedCursorAgentRuntimeModel {
  credentialSource: typeof CURSOR_AGENT_API_KEY_CREDENTIAL_SOURCE
  modelId: string
  runtimeModelId: string
}

function normalizeCursorModelId(value?: string | null): string | undefined {
  const trimmed = value?.trim()
  if (!trimmed) return undefined
  const rawModelId = trimmed.startsWith(CURSOR_AGENT_RUNTIME_MODEL_PREFIX)
    ? trimmed.slice(CURSOR_AGENT_RUNTIME_MODEL_PREFIX.length).trim()
    : trimmed
  return rawModelId || undefined
}

export function cursorAgentRuntimeModelId(modelId?: string | null): string {
  const normalizedModelId = normalizeCursorModelId(modelId) ?? CURSOR_AGENT_DEFAULT_MODEL_ID
  return `${CURSOR_AGENT_RUNTIME_MODEL_PREFIX}${normalizedModelId}`
}

export function isCursorAgentRuntimeModel(model?: string | null): boolean {
  const value = model?.trim()
  return Boolean(value && value.startsWith(CURSOR_AGENT_RUNTIME_MODEL_PREFIX))
}

export function parseCursorAgentRuntimeModel(
  model?: string | null,
): ParsedCursorAgentRuntimeModel {
  const modelId = normalizeCursorModelId(model) ?? CURSOR_AGENT_DEFAULT_MODEL_ID
  return {
    credentialSource: CURSOR_AGENT_API_KEY_CREDENTIAL_SOURCE,
    modelId,
    runtimeModelId: cursorAgentRuntimeModelId(modelId),
  }
}

export function cursorModelFromRuntimeModel(model?: string | null): string {
  return parseCursorAgentRuntimeModel(model).modelId
}

export function cursorCredentialSourceFromRuntimeModel(): typeof CURSOR_AGENT_API_KEY_CREDENTIAL_SOURCE {
  return CURSOR_AGENT_API_KEY_CREDENTIAL_SOURCE
}

export function clampCursorAgentIntelligenceLevelForRuntimeModel(
  _runtimeModelId: string | null | undefined,
  level?: string | null,
): PiCodexIntelligenceLevel {
  return parsePiCodexIntelligenceLevel(level ?? PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL)
}

export function clampCursorAgentSpeedForRuntimeModel(
  _runtimeModelId: string | null | undefined,
  speed?: string | null,
): PiCodexSpeed {
  return parsePiCodexSpeed(speed ?? PI_CODEX_DEFAULT_SPEED)
}

export function intelligenceOptionsForCursorAgentRuntimeModel() {
  return [{
    id: PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL,
    label: 'Default',
  }]
}

export function speedOptionsForCursorAgentRuntimeModel(): readonly PiCodexSpeedOption[] {
  return [{
    id: PI_CODEX_DEFAULT_SPEED,
    label: 'Standard',
    description: 'Default Cursor Agent SDK scheduling',
  }]
}
