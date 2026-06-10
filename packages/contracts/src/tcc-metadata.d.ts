export type TccMetadataValue = string | number | boolean | null | undefined

export type TccAuthenticatedIdentity = {
  userId?: string
  userName?: string
  userEmail?: string
  authProvider?: string
  orgId?: string
  orgName?: string
}

export type TccEnvironment = 'development' | 'production'

export type TccRuntimeModelMetadata = {
  provider: string
  modelId: string
  runtimeModel: string
}

export type TccModelMetadataOptions = {
  provider?: string
  model?: string
  modelId?: string
  runtimeModel?: string
  runtimeModelId?: string
  reasoningEffort?: string
  intelligenceLevel?: string
  speed?: string
  chatMode?: string
  purpose?: string
}

export type TccRunMetadataOptions = {
  apiKey?: string
  defaultAgent?: string
  agentPrefix?: string
  provider?: string
}

export function compactTccString(value: unknown): string | undefined
export function stringifyTccMetadataValue(value: unknown): string | undefined
export function sanitizeTccAgentSegment(value: unknown): string | undefined
export function normalizeTccProvider(provider: unknown): string | undefined
export function parseTccRuntimeModel(
  value: unknown,
  options?: { defaultProvider?: string },
): TccRuntimeModelMetadata
export function buildTccAgentName(prefix: unknown, provider: unknown): string | undefined
export function tccEnvironmentFromApiKey(apiKey: unknown): TccEnvironment | undefined
export function tccEmailDomain(email: unknown): string | undefined
export function stringTccMetadata(
  record?: Record<string, unknown>,
): Record<string, string>
export function buildTccIdentityMetadata(
  identity?: TccAuthenticatedIdentity,
): Record<string, string>
export function buildTccModelMetadata(
  options?: TccModelMetadataOptions,
): Record<string, string>
export function buildTccRunMetadata(
  metadata: Record<string, TccMetadataValue> | undefined,
  identity: TccAuthenticatedIdentity | undefined,
  options?: TccRunMetadataOptions,
): Record<string, string>
export function tccMetadataFingerprint(metadata: Record<string, unknown>): string
