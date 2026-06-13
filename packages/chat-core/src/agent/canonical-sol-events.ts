import type {
  AgentAssistantEvent,
  AgentContextEvent,
  AgentErrorEvent,
  AgentEvent,
  AgentMemoryCitation,
  AgentPermissionRequest,
  AgentResultEvent,
  AgentSystemEvent,
  AgentThinkingEvent,
  AgentToolCallEvent,
  ToolKind,
  ToolMetadata,
  ToolProtocol,
} from './types'
import {
  SOL_AGENT_EVENT_PROTOCOL,
  SOL_AGENT_EVENT_VERSION,
  type SolAgentEventProtocol,
  type SolAgentEventVersion,
} from './sol-events'

export type SolAgentEventKind =
  | 'turn.started'
  | 'turn.heartbeat'
  | 'turn.completed'
  | 'turn.error'
  | 'message.started'
  | 'message.delta'
  | 'message.completed'
  | 'reasoning.started'
  | 'reasoning.delta'
  | 'reasoning.completed'
  | 'tool.started'
  | 'tool.output.delta'
  | 'tool.completed'
  | 'permission.requested'
  | 'permission.resolved'
  | 'permission.expired'
  | 'permission.cancelled'
  | 'context.updated'
  | 'file.patch.updated'
  | 'system.notice'

export type CanonicalSolEventStatus =
  | 'queued'
  | 'running'
  | 'blocked'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'expired'

export interface CanonicalSolAgentEvent {
  protocol: SolAgentEventProtocol
  version: SolAgentEventVersion
  eventId: string
  conversationId: string
  turnId: string
  seq: number
  parentId?: string
  createdAt: number
  kind: SolAgentEventKind
  status?: CanonicalSolEventStatus
  source: 'pi' | (string & {})
  runId: string
  payload: Record<string, unknown>
  raw?: unknown
}

export interface CanonicalSolEventInput {
  eventId?: string
  conversationId: string
  turnId: string
  seq: number
  parentId?: string
  createdAt?: number
  kind: SolAgentEventKind
  status?: CanonicalSolEventStatus
  source?: 'pi' | (string & {})
  runId: string
  payload?: Record<string, unknown>
  raw?: unknown
}

export function createCanonicalSolAgentEvent(input: CanonicalSolEventInput): CanonicalSolAgentEvent {
  return {
    protocol: SOL_AGENT_EVENT_PROTOCOL,
    version: SOL_AGENT_EVENT_VERSION,
    eventId: input.eventId ?? `${input.turnId}:${input.seq}`,
    conversationId: input.conversationId,
    turnId: input.turnId,
    seq: input.seq,
    ...(input.parentId ? { parentId: input.parentId } : {}),
    createdAt: input.createdAt ?? Date.now(),
    kind: input.kind,
    ...(input.status ? { status: input.status } : {}),
    source: input.source ?? 'pi',
    runId: input.runId,
    payload: input.payload ?? {},
    ...(input.raw !== undefined ? { raw: input.raw } : {}),
  }
}

export function isCanonicalSolAgentEvent(value: unknown): value is CanonicalSolAgentEvent {
  if (!value || typeof value !== 'object') return false
  const event = value as Partial<CanonicalSolAgentEvent>
  return event.protocol === SOL_AGENT_EVENT_PROTOCOL
    && event.version === SOL_AGENT_EVENT_VERSION
    && typeof event.eventId === 'string'
    && typeof event.conversationId === 'string'
    && typeof event.turnId === 'string'
    && typeof event.seq === 'number'
    && Number.isFinite(event.seq)
    && typeof event.createdAt === 'number'
    && typeof event.kind === 'string'
    && typeof event.runId === 'string'
    && Boolean(event.payload && typeof event.payload === 'object')
}

function stringPayload(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function numberPayload(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function recordPayload(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function systemPresentationPayload(value: unknown): AgentSystemEvent['presentation'] | undefined {
  return value === 'stopped' || value === 'provider-backoff' ? value : undefined
}

function isMemoryCitationPayload(value: unknown): value is AgentMemoryCitation {
  if (!value || typeof value !== 'object') return false
  const citation = value as Partial<AgentMemoryCitation>
  return Array.isArray(citation.entries) && Array.isArray(citation.threadIds)
}

function payloadToolMetadata(payload: Record<string, unknown>): ToolMetadata | undefined {
  const tool = payload.tool
  if (tool && typeof tool === 'object') return tool as ToolMetadata
  return undefined
}

function normalizeToolResult(result: unknown, status?: CanonicalSolEventStatus): unknown {
  if (result && typeof result === 'object') {
    const value = result as Record<string, unknown>
    if ('success' in value || 'error' in value) return result
  }
  if (status === 'failed' || status === 'cancelled') return { error: result }
  return { success: result }
}

export function projectCanonicalSolEventToAgentEvents(event: CanonicalSolAgentEvent): AgentEvent[] {
  const base = {
    runId: event.runId,
    timestampMs: event.createdAt,
    raw: event,
    __adapter: event.source,
  }

  switch (event.kind) {
    case 'turn.started':
    case 'turn.heartbeat':
    case 'message.started':
      return []

    case 'turn.completed': {
      const result: AgentResultEvent = {
        ...base,
        type: 'result',
        exitCode: numberPayload(event.payload.exitCode) ?? (event.status === 'failed' ? 1 : 0),
      }
      return [result]
    }

    case 'turn.error': {
      const details = recordPayload(event.payload.details)
      const error: AgentErrorEvent = {
        ...base,
        type: 'error',
        message: stringPayload(event.payload.message, 'Agent turn failed.'),
        ...(details ? { details } : {}),
      }
      return [error]
    }

    case 'message.delta':
    case 'message.completed': {
      const assistant: AgentAssistantEvent = {
        ...base,
        type: 'assistant',
        text: stringPayload(event.payload.text),
        modelCallId: stringPayload(event.payload.itemId, event.parentId ?? event.eventId),
        isFinal: event.kind === 'message.completed',
        ...(isMemoryCitationPayload(event.payload.memoryCitation)
          ? { memoryCitation: event.payload.memoryCitation }
          : {}),
      }
      return [assistant]
    }

    case 'reasoning.started':
    case 'reasoning.delta':
    case 'reasoning.completed': {
      const thinking: AgentThinkingEvent = {
        ...base,
        type: 'thinking',
        subtype: event.kind === 'reasoning.started'
          ? 'started'
          : event.kind === 'reasoning.completed'
            ? 'completed'
            : 'delta',
        text: stringPayload(event.payload.text),
      }
      return [thinking]
    }

    case 'tool.started':
    case 'tool.output.delta':
    case 'tool.completed': {
      const tool = payloadToolMetadata(event.payload)
      const toolCall: AgentToolCallEvent = {
        ...base,
        type: 'tool_call',
        subtype: event.kind === 'tool.started'
          ? 'started'
          : event.kind === 'tool.completed'
            ? event.status === 'cancelled'
              ? 'cancelled'
              : 'completed'
            : 'streaming',
        callId: stringPayload(event.payload.toolId, event.parentId ?? event.eventId),
        toolName: stringPayload(event.payload.toolName, 'tool'),
        toolLabel: stringPayload(event.payload.label, stringPayload(event.payload.toolName, 'Running tool')),
        args: event.payload.args as Record<string, unknown> | undefined,
        ...(event.kind === 'tool.output.delta'
          ? { streamingOutput: stringPayload(event.payload.text) }
          : {}),
        ...(event.kind === 'tool.completed'
          ? { result: normalizeToolResult(event.payload.result, event.status) }
          : {}),
        ...(tool ? { tool } : {}),
      }
      return [toolCall]
    }

    case 'permission.requested': {
      const request = event.payload.request as AgentPermissionRequest | undefined
      if (!request) return []
      const toolCall: AgentToolCallEvent = {
        ...base,
        type: 'tool_call',
        subtype: 'pending',
        callId: stringPayload(event.payload.toolId, request.permissionId),
        toolName: stringPayload(event.payload.toolName, 'permission'),
        toolLabel: request.summary,
        args: { permissionRequest: request },
        requiresApproval: true,
        permissionRequest: request,
        tool: {
          kind: 'terminal',
          protocol: 'bash',
          isExploreLike: false,
        },
      }
      return [toolCall]
    }

    case 'permission.resolved':
    case 'permission.expired':
    case 'permission.cancelled': {
      const request = event.payload.request as AgentPermissionRequest | undefined
      const toolCall: AgentToolCallEvent = {
        ...base,
        type: 'tool_call',
        subtype: event.kind === 'permission.resolved' ? 'started' : 'cancelled',
        callId: stringPayload(event.payload.toolId, stringPayload(event.payload.permissionId, event.eventId)),
        toolName: stringPayload(event.payload.toolName, 'permission'),
        toolLabel: request?.summary ?? 'Permission request',
        args: request ? { permissionRequest: request } : undefined,
        tool: {
          kind: 'terminal',
          protocol: 'bash',
          isExploreLike: false,
        },
      }
      return [toolCall]
    }

    case 'context.updated': {
      const context: AgentContextEvent = {
        ...base,
        type: 'context',
        subtype: 'updated',
        usedTokens: numberPayload(event.payload.usedTokens),
        maxTokens: numberPayload(event.payload.maxTokens),
        inputTokens: numberPayload(event.payload.inputTokens),
        outputTokens: numberPayload(event.payload.outputTokens),
        cachedTokens: numberPayload(event.payload.cachedTokens),
        contextSource: 'provider',
      }
      return [context]
    }

    case 'file.patch.updated':
      return []

    case 'system.notice': {
      const presentation = systemPresentationPayload(event.payload.presentation)
      const details = recordPayload(event.payload.details)
      const system: AgentSystemEvent = {
        ...base,
        type: 'system',
        level: (event.payload.level as AgentSystemEvent['level']) ?? 'info',
        message: stringPayload(event.payload.message),
        display: event.payload.display === 'status' ? 'status' : 'notice',
        ...(presentation ? { presentation } : {}),
        ...(details ? { details } : {}),
      }
      return [system]
    }

    default: {
      const _never: never = event.kind
      return _never
    }
  }
}

export function projectCanonicalSolEventsToAgentEvents(events: CanonicalSolAgentEvent[]): AgentEvent[] {
  return events.flatMap((event) => projectCanonicalSolEventToAgentEvents(event))
}

export interface AgentEventToSolContext {
  conversationId: string
  turnId: string
  runId?: string
  source?: 'pi' | (string & {})
  nextSeq: () => number
}

function eventToolPayload(event: AgentToolCallEvent): Record<string, unknown> {
  const metadata = event.tool
  return {
    toolId: event.callId,
    toolName: event.toolName,
    label: event.toolLabel,
    args: event.args,
    result: event.result,
    text: event.streamingOutput,
    tool: metadata,
    kind: metadata?.kind,
    protocol: metadata?.protocol,
  }
}

export function agentEventToCanonicalSolEvents(
  event: AgentEvent,
  context: AgentEventToSolContext,
): CanonicalSolAgentEvent[] {
  const runId = context.runId ?? event.runId
  const createdAt = event.timestampMs ?? Date.now()
  const source = context.source ?? (event.__adapter as 'pi' | undefined) ?? 'pi'
  const mk = (
    kind: SolAgentEventKind,
    payload: Record<string, unknown> = {},
    status?: CanonicalSolEventStatus,
    parentId?: string,
  ) => createCanonicalSolAgentEvent({
    conversationId: context.conversationId,
    turnId: context.turnId,
    seq: context.nextSeq(),
    createdAt,
    kind,
    status,
    source,
    runId,
    payload,
    raw: event,
    parentId,
  })

  switch (event.type) {
    case 'thinking':
      return [mk(
        event.subtype === 'started'
          ? 'reasoning.started'
          : event.subtype === 'completed'
            ? 'reasoning.completed'
            : 'reasoning.delta',
        { text: event.text },
      )]

    case 'assistant':
      return [mk(event.isFinal ? 'message.completed' : 'message.delta', {
        itemId: event.modelCallId,
        text: event.text,
        role: 'assistant',
        ...(event.memoryCitation ? { memoryCitation: event.memoryCitation } : {}),
      })]

    case 'tool_call': {
      if (event.permissionRequest) {
        return [mk('permission.requested', {
          permissionId: event.permissionRequest.permissionId,
          toolId: event.callId,
          toolName: event.toolName,
          request: event.permissionRequest,
        }, 'blocked', event.callId)]
      }
      const payload = eventToolPayload(event)
      if (event.subtype === 'streaming') return [mk('tool.output.delta', payload, 'running', event.callId)]
      if (event.subtype === 'completed' || event.subtype === 'cancelled' || event.subtype === 'skipped') {
        return [mk('tool.completed', payload, event.subtype === 'cancelled' || event.subtype === 'skipped' ? 'cancelled' : 'completed', event.callId)]
      }
      return [mk('tool.started', payload, event.subtype === 'pending' ? 'blocked' : 'running', event.callId)]
    }

    case 'context':
      return [mk('context.updated', {
        usedTokens: event.usedTokens,
        maxTokens: event.maxTokens,
        inputTokens: event.inputTokens,
        outputTokens: event.outputTokens,
        cachedTokens: event.cachedTokens,
      })]

    case 'result':
      return [mk('turn.completed', { exitCode: event.exitCode }, event.exitCode && event.exitCode !== 0 ? 'failed' : 'completed')]

    case 'system':
      return [mk('system.notice', {
        level: event.level,
        message: event.message,
        display: event.display,
        ...(event.presentation ? { presentation: event.presentation } : {}),
        ...(event.details ? { details: event.details } : {}),
      })]

    case 'error':
      return [mk('turn.error', {
        message: event.message,
        ...(event.details ? { details: event.details } : {}),
      }, 'failed')]

    case 'log': {
      const payload: Record<string, unknown> = {
        toolId: `log-${createdAt}`,
        toolName: 'log',
        label: event.source,
        text: event.text,
        tool: {
          kind: 'terminal' satisfies ToolKind,
          protocol: 'bash' satisfies ToolProtocol,
          isExploreLike: false,
        },
      }
      return [mk('tool.output.delta', payload, 'running')]
    }

    case 'unknown':
      return [mk('system.notice', { level: 'info', message: event.originalType })]
  }
}
