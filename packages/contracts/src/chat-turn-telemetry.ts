// One finished chat turn, as Radius reports it to the backend. Shared by the
// Electron producer and the ingestion route. The payload names no telemetry
// vendor: the backend decides where a turn is stored, so that can change
// without shipping a new app. Identity is never part of the payload; the
// backend takes it from the access token, or from the install id when the
// sender is signed out.

export const CHAT_TURN_TELEMETRY_PATH = '/api/telemetry/chat-turns'
export const CHAT_TURN_TELEMETRY_SCHEMA_VERSION = 1

export const CHAT_TURN_TELEMETRY_LIMITS = {
  /** Largest request body the producer sends; under the platform's 4.5 MB cap. */
  bodyBytes: 3_500_000,
  promptChars: 50_000,
  responseChars: 200_000,
  toolCalls: 200,
  /** Serialized size of one tool call's arguments or result. */
  toolTextChars: 16_000,
  errorChars: 4_000,
  /** Ids, model names and other short dimensions. */
  dimensionChars: 200,
} as const

export const CHAT_TURN_TELEMETRY_TRUNCATION_SUFFIX = '… [truncated]'

export const CHAT_TURN_TELEMETRY_STATUSES = ['completed', 'cancelled', 'failed'] as const
export type ChatTurnTelemetryStatus = typeof CHAT_TURN_TELEMETRY_STATUSES[number]

export const CHAT_TURN_TELEMETRY_TOOL_STATUSES = ['completed', 'failed', 'cancelled'] as const
export type ChatTurnTelemetryToolStatus = typeof CHAT_TURN_TELEMETRY_TOOL_STATUSES[number]

export type ChatTurnTelemetryTool = {
  toolCallId: string
  name: string
  /** Unix milliseconds. */
  startedAt: number
  completedAt: number
  status: ChatTurnTelemetryToolStatus
  /** JSON arguments when small, otherwise truncated text. */
  input?: unknown
  output?: unknown
}

export type ChatTurnTelemetryUsage = {
  inputTokens?: number
  outputTokens?: number
  cachedTokens?: number
}

export type ChatTurnTelemetryPayload = {
  schemaVersion: typeof CHAT_TURN_TELEMETRY_SCHEMA_VERSION
  turnId: string
  /** Shared by the turns of one chat. */
  sessionId: string
  conversationId: string
  runId: string
  /** Runtime provider / harness id, e.g. 'pi', 'claude-code', 'codex', 'cursor'. */
  provider: string
  modelId: string
  /** The model the harness last reported, when it differs from the requested one. */
  usedModelId?: string
  harnessLabel?: string
  chatMode?: string
  reasoningEffort?: string
  speed?: string
  origin: 'user' | 'agent'
  status: ChatTurnTelemetryStatus
  errorMessage?: string
  prompt: string
  response: string
  /** Unix milliseconds. */
  startedAt: number
  completedAt: number
  firstOutputAt?: number
  /** The last usage snapshot the provider reported; not a guaranteed turn total. */
  usage?: ChatTurnTelemetryUsage
  /** `domain@hash` of the learned browser skill injected into the turn. */
  domainSkill?: string
  /** Release environment: local, nightly, stable, ... */
  environment?: string
  appVersion?: string
  /**
   * True when any part of the turn was dropped or shortened, by the app or by
   * the backend: the prompt, the reply, the error, a tool's arguments or
   * result, the list of tool calls, or a label.
   */
  truncated?: boolean
  tools: ChatTurnTelemetryTool[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Called when a value had to be shortened, so the turn can be marked. */
type OnShortened = () => void

function dimension(value: unknown, onShortened?: OnShortened): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (trimmed.length > CHAT_TURN_TELEMETRY_LIMITS.dimensionChars) onShortened?.()
  return trimmed.slice(0, CHAT_TURN_TELEMETRY_LIMITS.dimensionChars) || undefined
}

function text(value: unknown, maxChars: number, onShortened?: OnShortened): string | undefined {
  if (typeof value !== 'string') return undefined
  // Room for the suffix, so text the producer already truncated is not cut twice.
  const limit = maxChars + CHAT_TURN_TELEMETRY_TRUNCATION_SUFFIX.length
  if (value.length > limit) onShortened?.()
  return value.slice(0, limit)
}

// The latest time a Date can hold. A larger number is not a time, and would
// fail later when the turn is stored instead of being refused here.
const LATEST_TIMESTAMP_MS = 8_640_000_000_000_000

function timestamp(value: unknown): number | undefined {
  return typeof value === 'number' && value > 0 && value <= LATEST_TIMESTAMP_MS ? value : undefined
}

function tokenCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : undefined
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? value as T : undefined
}

/**
 * Bounds a tool's arguments or result. A small value stays structured so it can
 * be read and filtered as JSON; anything larger becomes truncated text, and
 * `onShortened` is called so the turn can be marked as incomplete.
 */
export function boundChatTurnToolPayload(value: unknown, onShortened?: OnShortened): unknown {
  if (value === undefined || value === null) return undefined
  const limit = CHAT_TURN_TELEMETRY_LIMITS.toolTextChars
  const truncate = (encoded: string) => {
    if (encoded.length <= limit) return encoded
    onShortened?.()
    return `${encoded.slice(0, limit)}${CHAT_TURN_TELEMETRY_TRUNCATION_SUFFIX}`
  }
  if (typeof value === 'string') return truncate(value)
  let encoded: string | undefined
  try {
    encoded = JSON.stringify(value)
  } catch {
    encoded = undefined
  }
  if (encoded === undefined) return truncate(String(value))
  return encoded.length <= limit ? value : truncate(encoded)
}

function normalizeTool(value: unknown, onShortened: OnShortened): ChatTurnTelemetryTool | null {
  if (!isRecord(value)) return null
  const startedAt = timestamp(value.startedAt)
  const completedAt = timestamp(value.completedAt)
  const status = oneOf(value.status, CHAT_TURN_TELEMETRY_TOOL_STATUSES)
  if (startedAt === undefined || completedAt === undefined || !status) return null
  const input = boundChatTurnToolPayload(value.input, onShortened)
  const output = boundChatTurnToolPayload(value.output, onShortened)
  return {
    toolCallId: dimension(value.toolCallId, onShortened) ?? 'tool',
    name: dimension(value.name, onShortened) ?? 'tool',
    startedAt,
    completedAt,
    status,
    ...(input !== undefined ? { input } : {}),
    ...(output !== undefined ? { output } : {}),
  }
}

function normalizeUsage(value: unknown): ChatTurnTelemetryUsage | undefined {
  if (!isRecord(value)) return undefined
  const inputTokens = tokenCount(value.inputTokens)
  const outputTokens = tokenCount(value.outputTokens)
  const cachedTokens = tokenCount(value.cachedTokens)
  if (inputTokens === undefined && outputTokens === undefined && cachedTokens === undefined) return undefined
  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(cachedTokens !== undefined ? { cachedTokens } : {}),
  }
}

/**
 * Validates an untrusted request body. Returns a payload holding only known,
 * bounded fields, or null when a required field is missing or malformed.
 */
export function normalizeChatTurnTelemetry(value: unknown): ChatTurnTelemetryPayload | null {
  if (!isRecord(value) || value.schemaVersion !== CHAT_TURN_TELEMETRY_SCHEMA_VERSION) return null
  // Anything this function has to shorten marks the turn, as the app does for
  // what it shortens itself.
  let shortened = false
  const onShortened = () => {
    shortened = true
  }
  const turnId = dimension(value.turnId, onShortened)
  const provider = dimension(value.provider, onShortened)
  const origin = oneOf(value.origin, ['user', 'agent'] as const)
  const status = oneOf(value.status, CHAT_TURN_TELEMETRY_STATUSES)
  const prompt = text(value.prompt, CHAT_TURN_TELEMETRY_LIMITS.promptChars, onShortened)
  const response = text(value.response, CHAT_TURN_TELEMETRY_LIMITS.responseChars, onShortened)
  const startedAt = timestamp(value.startedAt)
  const completedAt = timestamp(value.completedAt)
  if (
    !turnId || !provider || !origin || !status
    || prompt === undefined || response === undefined
    || startedAt === undefined || completedAt === undefined
    || !Array.isArray(value.tools)
  ) return null

  const tools: ChatTurnTelemetryTool[] = []
  for (const candidate of value.tools.slice(0, CHAT_TURN_TELEMETRY_LIMITS.toolCalls)) {
    const tool = normalizeTool(candidate, onShortened)
    if (!tool) return null
    tools.push(tool)
  }
  if (value.tools.length > tools.length) onShortened()

  const optional = {
    usedModelId: dimension(value.usedModelId, onShortened),
    harnessLabel: dimension(value.harnessLabel, onShortened),
    chatMode: dimension(value.chatMode, onShortened),
    reasoningEffort: dimension(value.reasoningEffort, onShortened),
    speed: dimension(value.speed, onShortened),
    errorMessage: text(value.errorMessage, CHAT_TURN_TELEMETRY_LIMITS.errorChars, onShortened),
    firstOutputAt: timestamp(value.firstOutputAt),
    usage: normalizeUsage(value.usage),
    domainSkill: dimension(value.domainSkill, onShortened),
    environment: dimension(value.environment, onShortened),
    appVersion: dimension(value.appVersion, onShortened),
  }
  const identifiers = {
    sessionId: dimension(value.sessionId, onShortened) ?? '',
    conversationId: dimension(value.conversationId, onShortened) ?? '',
    runId: dimension(value.runId, onShortened) ?? '',
    modelId: dimension(value.modelId, onShortened) ?? '',
  }
  return {
    schemaVersion: CHAT_TURN_TELEMETRY_SCHEMA_VERSION,
    turnId,
    sessionId: identifiers.sessionId,
    conversationId: identifiers.conversationId,
    runId: identifiers.runId,
    provider,
    modelId: identifiers.modelId,
    origin,
    status,
    prompt,
    response,
    startedAt,
    completedAt,
    ...Object.fromEntries(Object.entries(optional).filter((entry) => entry[1] !== undefined)),
    // Read last, after everything above has had the chance to shorten a field.
    ...(value.truncated === true || shortened ? { truncated: true } : {}),
    tools,
  }
}
