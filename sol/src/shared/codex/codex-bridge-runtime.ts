import {
  PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL,
  PI_CODEX_DEFAULT_SPEED,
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
export const CODEX_BRIDGE_CONFIG_CREDENTIAL_SOURCE = 'codex-config' as const

export type CodexBridgeCredentialSource = typeof CODEX_BRIDGE_CONFIG_CREDENTIAL_SOURCE

export const CODEX_BRIDGE_DEFAULT_CREDENTIAL_SOURCE = CODEX_BRIDGE_CONFIG_CREDENTIAL_SOURCE

export const CODEX_BRIDGE_CREDENTIAL_SOURCES = [
  CODEX_BRIDGE_CONFIG_CREDENTIAL_SOURCE,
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
  void credentialSource
  void modelId
  return CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID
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
  void credentialSource
  const value = model?.trim()
  const modelId = value && !value.startsWith(`${CODEX_BRIDGE_PROVIDER_ID}/`) ? value : undefined

  return {
    credentialSource: CODEX_BRIDGE_DEFAULT_CREDENTIAL_SOURCE,
    ...(modelId ? { modelId } : {}),
    runtimeModelId: CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID,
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
  void model
  void credentialSource
  return undefined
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
  void runtimeModelId
  return false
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
  void runtimeModelId
  return false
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
  void runtimeModelId
  return [{ id: PI_CODEX_DEFAULT_SPEED, label: 'Standard', description: 'Configured by Codex' }]
}

export function codexServiceTierFromSpeed(speed?: string | null): string | undefined {
  void speed
  return undefined
}

export function codexModelProviderFromCredentialSource(
  credentialSource?: string | null,
): string | undefined {
  void credentialSource
  return undefined
}

export function isCodexBridgePiCredentialSource(value: unknown): value is never {
  void value
  return false
}
