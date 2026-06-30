import {
  PI_AZURE_OPENAI_PROVIDER_ID,
  PI_OPENAI_API_PROVIDER_ID,
  PI_OPENAI_CODEX_PROVIDER_ID,
  type PiInferenceProviderId,
} from '../pi/inference-providers.ts'
import {
  PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL,
  PI_CODEX_DEFAULT_SPEED,
  PI_CODEX_SPEED_OPTIONS,
  parsePiCodexIntelligenceLevel,
  parsePiCodexSpeed,
  type PiCodexIntelligenceLevel,
  type PiCodexSpeed,
  type PiCodexSpeedOption,
} from '../pi/codex-runtime-settings.ts'

export const CODEX_BRIDGE_PROVIDER_ID = 'codex-bridge' as const
export const CODEX_BRIDGE_DEFAULT_MODEL_ID = 'default' as const
export const CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID =
  `${CODEX_BRIDGE_PROVIDER_ID}/${CODEX_BRIDGE_DEFAULT_MODEL_ID}` as const
export const CODEX_BRIDGE_PRIORITY_SERVICE_TIER = 'priority' as const

export type CodexBridgeCredentialSource =
  | typeof PI_OPENAI_CODEX_PROVIDER_ID
  | typeof PI_OPENAI_API_PROVIDER_ID
  | typeof PI_AZURE_OPENAI_PROVIDER_ID

export const CODEX_BRIDGE_DEFAULT_CREDENTIAL_SOURCE = PI_OPENAI_CODEX_PROVIDER_ID

export const CODEX_BRIDGE_CREDENTIAL_SOURCES = [
  PI_OPENAI_CODEX_PROVIDER_ID,
  PI_OPENAI_API_PROVIDER_ID,
  PI_AZURE_OPENAI_PROVIDER_ID,
] as const satisfies readonly CodexBridgeCredentialSource[]

const CODEX_BRIDGE_CREDENTIAL_SOURCE_SET = new Set<string>(CODEX_BRIDGE_CREDENTIAL_SOURCES)
const CODEX_BRIDGE_REASONING_LEVELS: readonly PiCodexIntelligenceLevel[] = [
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
]

export interface ParsedCodexBridgeRuntimeModel {
  credentialSource: CodexBridgeCredentialSource
  modelId?: string
  runtimeModelId: string
}

export function isCodexBridgeCredentialSource(value: unknown): value is CodexBridgeCredentialSource {
  return typeof value === 'string' && CODEX_BRIDGE_CREDENTIAL_SOURCE_SET.has(value)
}

export function parseCodexBridgeCredentialSource(value: unknown): CodexBridgeCredentialSource {
  return isCodexBridgeCredentialSource(value) ? value : CODEX_BRIDGE_DEFAULT_CREDENTIAL_SOURCE
}

export function codexBridgeRuntimeModelId(
  credentialSource: CodexBridgeCredentialSource,
  modelId?: string | null,
): string {
  const source = parseCodexBridgeCredentialSource(credentialSource)
  const model = modelId?.trim()
  if (source === CODEX_BRIDGE_DEFAULT_CREDENTIAL_SOURCE) {
    return model && model !== CODEX_BRIDGE_DEFAULT_MODEL_ID
      ? `${CODEX_BRIDGE_PROVIDER_ID}/${model}`
      : CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID
  }
  return `${CODEX_BRIDGE_PROVIDER_ID}/${source}/${model || CODEX_BRIDGE_DEFAULT_MODEL_ID}`
}

export function isCodexBridgeRuntimeModel(model?: string | null): boolean {
  const value = model?.trim()
  return Boolean(value && (
    value === CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID ||
    value.startsWith(`${CODEX_BRIDGE_PROVIDER_ID}/`)
  ))
}

export function parseCodexBridgeRuntimeModel(
  model?: string | null,
  credentialSource?: string | null,
): ParsedCodexBridgeRuntimeModel {
  const value = model?.trim()
  const explicitSource = isCodexBridgeCredentialSource(credentialSource) ? credentialSource : undefined
  const fallbackSource = explicitSource ?? CODEX_BRIDGE_DEFAULT_CREDENTIAL_SOURCE

  if (!value || !value.startsWith(`${CODEX_BRIDGE_PROVIDER_ID}/`)) {
    const modelId = value || undefined
    return {
      credentialSource: fallbackSource,
      modelId,
      runtimeModelId: codexBridgeRuntimeModelId(fallbackSource, modelId),
    }
  }

  const suffix = value.slice(CODEX_BRIDGE_PROVIDER_ID.length + 1).trim()
  if (!suffix || suffix === CODEX_BRIDGE_DEFAULT_MODEL_ID) {
    return {
      credentialSource: fallbackSource,
      runtimeModelId: codexBridgeRuntimeModelId(fallbackSource),
    }
  }

  const slashIndex = suffix.indexOf('/')
  const firstSegment = slashIndex >= 0 ? suffix.slice(0, slashIndex) : suffix
  const source = isCodexBridgeCredentialSource(firstSegment)
    ? firstSegment
    : fallbackSource
  const modelId = isCodexBridgeCredentialSource(firstSegment)
    ? suffix.slice(firstSegment.length + 1).trim() || undefined
    : suffix

  return {
    credentialSource: source,
    modelId: modelId === CODEX_BRIDGE_DEFAULT_MODEL_ID ? undefined : modelId,
    runtimeModelId: codexBridgeRuntimeModelId(source, modelId),
  }
}

export function codexCredentialSourceFromRuntimeModel(
  model?: string | null,
  credentialSource?: string | null,
): CodexBridgeCredentialSource {
  return parseCodexBridgeRuntimeModel(model, credentialSource).credentialSource
}

export function codexModelFromRuntimeModel(
  model?: string | null,
  credentialSource?: string | null,
): string | undefined {
  return parseCodexBridgeRuntimeModel(model, credentialSource).modelId
}

export function codexReasoningEffortFromIntelligenceLevel(
  level?: string | null,
): PiCodexIntelligenceLevel | null {
  const parsed = parsePiCodexIntelligenceLevel(level ?? PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL)
  return parsed === 'off' ? null : parsed
}

export function supportedIntelligenceLevelsForCodexBridgeRuntimeModel(
  runtimeModelId?: string | null,
): readonly PiCodexIntelligenceLevel[] {
  return isCodexBridgeRuntimeModel(runtimeModelId)
    ? CODEX_BRIDGE_REASONING_LEVELS
    : [PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL]
}

export function intelligenceOptionsForCodexBridgeRuntimeModel(runtimeModelId?: string | null) {
  return supportedIntelligenceLevelsForCodexBridgeRuntimeModel(runtimeModelId)
    .map((level) => ({
      id: level,
      label: level === 'xhigh'
        ? 'Extra High'
        : level.slice(0, 1).toUpperCase() + level.slice(1),
    }))
}

export function shouldShowCodexBridgeIntelligenceControl(runtimeModelId?: string | null): boolean {
  return supportedIntelligenceLevelsForCodexBridgeRuntimeModel(runtimeModelId)
    .some((level) => level !== 'off')
}

export function clampCodexBridgeIntelligenceLevelForRuntimeModel(
  runtimeModelId: string | null | undefined,
  level?: string | null,
): PiCodexIntelligenceLevel {
  if (!isCodexBridgeRuntimeModel(runtimeModelId)) return parsePiCodexIntelligenceLevel(level)
  const requested = parsePiCodexIntelligenceLevel(level)
  const supported = supportedIntelligenceLevelsForCodexBridgeRuntimeModel(runtimeModelId)
  return supported.includes(requested) ? requested : PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL
}

export function supportsCodexBridgePrioritySpeedForRuntimeModel(runtimeModelId?: string | null): boolean {
  const source = codexCredentialSourceFromRuntimeModel(runtimeModelId)
  return source === PI_OPENAI_CODEX_PROVIDER_ID || source === PI_OPENAI_API_PROVIDER_ID
}

export function clampCodexBridgeSpeedForRuntimeModel(
  runtimeModelId: string | null | undefined,
  speed?: string | null,
): PiCodexSpeed {
  const parsed = parsePiCodexSpeed(speed)
  if (parsed === 'fast' && !supportsCodexBridgePrioritySpeedForRuntimeModel(runtimeModelId)) {
    return PI_CODEX_DEFAULT_SPEED
  }
  return parsed
}

export function speedOptionsForCodexBridgeRuntimeModel(
  runtimeModelId?: string | null,
): readonly PiCodexSpeedOption[] {
  return supportsCodexBridgePrioritySpeedForRuntimeModel(runtimeModelId)
    ? PI_CODEX_SPEED_OPTIONS
    : PI_CODEX_SPEED_OPTIONS.filter((option) => option.id === PI_CODEX_DEFAULT_SPEED)
}

export function codexServiceTierFromSpeed(speed?: string | null): string | undefined {
  return parsePiCodexSpeed(speed) === 'fast' ? CODEX_BRIDGE_PRIORITY_SERVICE_TIER : undefined
}

export function codexModelProviderFromCredentialSource(
  credentialSource?: string | null,
): string | undefined {
  const source = parseCodexBridgeCredentialSource(credentialSource)
  if (source === PI_OPENAI_API_PROVIDER_ID) return 'openai'
  if (source === PI_AZURE_OPENAI_PROVIDER_ID) return PI_AZURE_OPENAI_PROVIDER_ID
  return undefined
}

export function isCodexBridgePiCredentialSource(value: unknown): value is PiInferenceProviderId {
  return isCodexBridgeCredentialSource(value)
}
