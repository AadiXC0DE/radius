import type { RunInput, StepInput, ToolCallInput } from '@contextcompany/custom'
import type { CanonicalRadiusAgentEvent } from '@inspector/chat-core'
import {
  buildTccAgentName,
  buildTccIdentityMetadata,
  buildTccModelMetadata,
  parseTccRuntimeModel,
  stringTccMetadata,
  tccEnvironmentFromApiKey,
} from '@inspector/contracts'

import { getActiveDomainSkillVersion } from './domain-skill-versions'
import {
  extractTccRunUuid,
  readPiTccCustomEndpoint,
  readPiTccDebugEnabled,
  readPiTccTelemetryApiKey,
  shouldCreatePiTccTelemetrySession,
  type PiTccTelemetryEnv,
  type PiTccTelemetryUser,
} from './pi-session'

/**
 * Harness-agnostic TCC chat telemetry, recorded at the chat-turn-service
 * altitude: every harness — the legacy Pi runner, bundled runtime extensions,
 * and external-process extensions — funnels its canonical events through the
 * turn service, so tapping there gives new harnesses telemetry by default with
 * zero per-extension wiring. The one exception is the Pi harness itself, which
 * keeps its richer raw-event instrumentation inside the agent host
 * (agent-host-entry.ts); the turn service skips Pi turns here to avoid double
 * logging. Fold Pi into this path once TCC ingests canonical events.
 */

export type ChatTurnTccTelemetryStart = {
  turnId: string
  /** Groups turns of one chat into a TCC session (mirrors Pi's chatId). */
  chatSessionId: string
  conversationId: string
  runId: string
  /** Runtime provider / harness id, e.g. 'claude-code', 'codex', 'cursor'. */
  provider: string
  modelId: string
  harnessLabel?: string
  chatMode?: string
  origin: 'user' | 'agent'
  userText: string
  startedAt: number
}

export type ChatTurnTccTelemetryEnd = {
  status: 'completed' | 'cancelled' | 'failed'
  message?: string
  completedAt: number
  /**
   * The model the harness last reported while streaming events, which can
   * differ from the requested model (catalog resolution, provider fallback).
   */
  usedModelId?: string
}

type TccCustomSdk = Pick<typeof import('@contextcompany/custom'), 'configure' | 'sendRun'>

type ChatTurnTccRecorderOptions = {
  env?: PiTccTelemetryEnv
  sdk?: () => Promise<TccCustomSdk>
  readShareChatTelemetry?: () => Promise<boolean>
  resolveUser?: () => Promise<PiTccTelemetryUser | undefined>
}

type TurnRecord = {
  context: ChatTurnTccTelemetryStart
  gate: Promise<boolean>
  user: Promise<PiTccTelemetryUser | undefined>
  assistantSegmentOrder: string[]
  assistantFinalBySegment: Map<string, string>
  assistantDeltasBySegment: Map<string, string[]>
  assistantChars: number
  responseTruncated: boolean
  toolStartsById: Map<string, number>
  toolCalls: ToolCallInput[]
  toolCallsTruncated: boolean
  errorMessage?: string
}

// Turn transcripts stay resident until the turn ends, so bound them: the run
// payload is a summary for TCC dashboards, not an archival copy of the chat.
const MAX_PROMPT_CHARS = 50_000
const MAX_RESPONSE_CHARS = 200_000
const MAX_TOOL_CALLS = 200
const MAX_TOOL_TEXT_CHARS = 16_000

function truncate(text: string, limit: number): string {
  if (text.length <= limit) return text
  return `${text.slice(0, limit)}… [truncated]`
}

function stringPayload(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function toolText(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value === 'string') return truncate(value, MAX_TOOL_TEXT_CHARS)
  try {
    return truncate(JSON.stringify(value), MAX_TOOL_TEXT_CHARS)
  } catch {
    return truncate(String(value), MAX_TOOL_TEXT_CHARS)
  }
}

async function loadTccCustomSdk(): Promise<TccCustomSdk> {
  return await import('@contextcompany/custom')
}

async function readShareChatTelemetryPreference(): Promise<boolean> {
  const { getNativeSettingsPreferences } = await import('../../../features/settings/settings-preferences-store.ts')
  return getNativeSettingsPreferences().shareChatTelemetry
}

async function resolveChatTurnTccTelemetryUser(): Promise<PiTccTelemetryUser | undefined> {
  const { resolvePiTccTelemetryUser } = await import('./identity.ts')
  return await resolvePiTccTelemetryUser()
}

function assistantResponseText(record: TurnRecord): string {
  const segments = record.assistantSegmentOrder
    .map((segmentId) =>
      record.assistantFinalBySegment.get(segmentId)
        ?? record.assistantDeltasBySegment.get(segmentId)?.join('')
        ?? '')
    .filter((text) => text.length > 0)
  const joined = segments.join('\n\n')
  return record.responseTruncated ? `${joined}… [truncated]` : joined
}

function buildChatTurnTccMetadata(
  env: PiTccTelemetryEnv,
  record: TurnRecord,
  end: ChatTurnTccTelemetryEnd,
  user: PiTccTelemetryUser | undefined,
): Record<string, string> {
  const { context } = record
  const environment = tccEnvironmentFromApiKey(readPiTccTelemetryApiKey(env))
  const model = parseTccRuntimeModel(context.modelId, { defaultProvider: context.provider })
  // Read at metadata-build time (turn end), so the skill version noted while
  // building this turn's prompt hint is already registered.
  const domainSkill = getActiveDomainSkillVersion(context.conversationId)
  return stringTccMetadata({
    'tcc.agent': buildTccAgentName('radius-browser-chat', context.provider) ?? 'radius-browser-chat',
    product: 'radius',
    agent: context.provider,
    feature: 'chat',
    origin: context.origin,
    conversationId: context.conversationId,
    turnId: context.turnId,
    turnStatus: end.status,
    ...(context.harnessLabel ? { harness: context.harnessLabel } : {}),
    ...(domainSkill ? { domainSkill: `${domainSkill.domain}@${domainSkill.hash}` } : {}),
    ...(environment ? { environment } : {}),
    ...buildTccModelMetadata({
      provider: model.provider || context.provider,
      model: context.modelId,
      modelId: model.modelId,
      runtimeModel: model.runtimeModel,
      chatMode: context.chatMode,
    }),
    ...buildTccIdentityMetadata(user),
    ...(record.responseTruncated || record.toolCallsTruncated ? { truncated: 'true' } : {}),
  })
}

function buildChatTurnTccRunInput(
  env: PiTccTelemetryEnv,
  record: TurnRecord,
  end: ChatTurnTccTelemetryEnd,
  user: PiTccTelemetryUser | undefined,
): RunInput {
  const { context } = record
  const userPrompt = truncate(context.userText, MAX_PROMPT_CHARS)
    || (context.origin === 'agent' ? '(agent-initiated turn)' : '(no user text)')
  const response = assistantResponseText(record)
  const startTime = new Date(context.startedAt)
  const endTime = new Date(end.completedAt)
  const statusCode = end.status === 'failed' ? 2 : 0
  const statusMessage = end.message
    ?? record.errorMessage
    ?? (end.status === 'cancelled' ? 'cancelled' : undefined)
  const step: StepInput = {
    prompt: userPrompt,
    response,
    startTime,
    endTime,
    statusCode,
    ...(statusMessage ? { statusMessage } : {}),
    model: {
      requested: context.modelId,
      used: end.usedModelId || context.modelId,
    },
  }
  return {
    runId: extractTccRunUuid(context.runId),
    sessionId: context.chatSessionId,
    conversational: true,
    prompt: { user_prompt: userPrompt },
    response,
    startTime,
    endTime,
    statusCode,
    ...(statusMessage ? { statusMessage } : {}),
    metadata: buildChatTurnTccMetadata(env, record, end, user),
    steps: [step],
    ...(record.toolCalls.length > 0 ? { toolCalls: record.toolCalls } : {}),
  }
}

export class ChatTurnTccTelemetryRecorder {
  private readonly env: PiTccTelemetryEnv
  private readonly loadSdk: () => Promise<TccCustomSdk>
  private readonly readPreference: () => Promise<boolean>
  private readonly resolveUser: () => Promise<PiTccTelemetryUser | undefined>
  private readonly records = new Map<string, TurnRecord>()

  constructor(options: ChatTurnTccRecorderOptions = {}) {
    this.env = options.env ?? process.env
    this.loadSdk = options.sdk ?? loadTccCustomSdk
    this.readPreference = options.readShareChatTelemetry ?? readShareChatTelemetryPreference
    this.resolveUser = options.resolveUser ?? resolveChatTurnTccTelemetryUser
  }

  beginTurn(context: ChatTurnTccTelemetryStart): void {
    const gate = this.readPreference()
      .then((preference) => shouldCreatePiTccTelemetrySession(preference, this.env))
      .catch(() => false)
    const record: TurnRecord = {
      context,
      gate,
      // Resolve identity once per turn, up front, so a sign-out mid-turn still
      // attributes the run to the user who started it.
      user: gate.then((enabled) => (enabled ? this.resolveUser() : undefined)).catch(() => undefined),
      assistantSegmentOrder: [],
      assistantFinalBySegment: new Map(),
      assistantDeltasBySegment: new Map(),
      assistantChars: 0,
      responseTruncated: false,
      toolStartsById: new Map(),
      toolCalls: [],
      toolCallsTruncated: false,
    }
    this.records.set(context.turnId, record)
    // Stop accumulating as soon as we know telemetry is off for this turn.
    void gate.then((enabled) => {
      if (!enabled && this.records.get(context.turnId) === record) {
        this.records.delete(context.turnId)
      }
    })
  }

  recordEvents(turnId: string, events: readonly CanonicalRadiusAgentEvent[]): void {
    const record = this.records.get(turnId)
    if (!record) return
    for (const event of events) {
      switch (event.kind) {
        case 'message.delta':
        case 'message.completed': {
          const text = stringPayload(event.payload.text)
          if (!text) break
          if (record.assistantChars >= MAX_RESPONSE_CHARS) {
            record.responseTruncated = true
            break
          }
          const segmentId = stringPayload(event.payload.itemId) || event.parentId || event.eventId
          if (!record.assistantFinalBySegment.has(segmentId) && !record.assistantDeltasBySegment.has(segmentId)) {
            record.assistantSegmentOrder.push(segmentId)
          }
          // Mirrors the reducer: a completed segment's text is authoritative
          // and replaces that segment's accumulated deltas.
          if (event.kind === 'message.completed') {
            const previous = record.assistantDeltasBySegment.get(segmentId)?.join('').length
              ?? record.assistantFinalBySegment.get(segmentId)?.length
              ?? 0
            record.assistantDeltasBySegment.delete(segmentId)
            record.assistantFinalBySegment.set(segmentId, text)
            record.assistantChars += text.length - previous
          } else {
            const deltas = record.assistantDeltasBySegment.get(segmentId) ?? []
            deltas.push(text)
            record.assistantDeltasBySegment.set(segmentId, deltas)
            record.assistantChars += text.length
          }
          break
        }
        case 'tool.started': {
          const toolId = stringPayload(event.payload.toolId) || event.eventId
          record.toolStartsById.set(toolId, event.createdAt)
          break
        }
        case 'tool.completed': {
          // Always clear the start-time entry, even past the cap, so
          // toolStartsById cannot grow for the rest of a long turn.
          const toolId = stringPayload(event.payload.toolId) || event.parentId || event.eventId
          const startedAt = record.toolStartsById.get(toolId)
          record.toolStartsById.delete(toolId)
          if (record.toolCalls.length >= MAX_TOOL_CALLS) {
            record.toolCallsTruncated = true
            break
          }
          const args = toolText(event.payload.args)
          const result = toolText(event.payload.result)
          record.toolCalls.push({
            toolCallId: toolId,
            name: stringPayload(event.payload.toolName) || 'tool',
            startTime: new Date(startedAt ?? event.createdAt),
            endTime: new Date(event.createdAt),
            statusCode: event.status === 'failed' ? 2 : 0,
            ...(event.status === 'cancelled' ? { statusMessage: 'cancelled' } : {}),
            ...(args !== undefined ? { args } : {}),
            ...(result !== undefined ? { result } : {}),
          })
          break
        }
        case 'turn.error': {
          const message = stringPayload(event.payload.message)
          if (message) record.errorMessage = message
          break
        }
        default:
          break
      }
    }
  }

  /**
   * Flush the turn's run to TCC. Pops the record synchronously so a
   * subsequent abandonTurn (dispose) cannot race the async send.
   */
  finishTurn(turnId: string, end: ChatTurnTccTelemetryEnd): Promise<void> {
    const record = this.records.get(turnId)
    if (!record) return Promise.resolve()
    this.records.delete(turnId)
    return (async () => {
      const enabled = await record.gate
      if (!enabled) return
      try {
        const sdk = await this.loadSdk()
        const endpoint = readPiTccCustomEndpoint(this.env)
        sdk.configure({
          apiKey: readPiTccTelemetryApiKey(this.env),
          ...(endpoint ? { url: endpoint } : {}),
          debug: readPiTccDebugEnabled(this.env),
        })
        const user = await record.user
        await sdk.sendRun(buildChatTurnTccRunInput(this.env, record, end, user))
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        console.warn('[chat-turn-service] failed to send TCC chat telemetry:', message)
      }
    })()
  }

  /** Drop a turn's record without sending (turn disposed without an end). */
  abandonTurn(turnId: string): void {
    this.records.delete(turnId)
  }
}

export const chatTurnTccTelemetryRecorder = new ChatTurnTccTelemetryRecorder()
