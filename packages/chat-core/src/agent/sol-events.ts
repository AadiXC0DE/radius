import type {
  AgentAssistantEvent,
  AgentContextEvent,
  AgentErrorEvent,
  AgentEvent,
  AgentResultEvent,
  AgentThinkingEvent,
  AgentToolCallEvent,
  ToolKind,
  ToolMetadata,
  ToolProtocol,
} from './types'

export const SOL_AGENT_EVENT_PROTOCOL = 'sol.agent.event' as const
export const SOL_AGENT_EVENT_VERSION = 1 as const

export type SolAgentEventProtocol = typeof SOL_AGENT_EVENT_PROTOCOL
export type SolAgentEventVersion = typeof SOL_AGENT_EVENT_VERSION

export type SolAgentEventType =
  | 'turn.started'
  | 'turn.completed'
  | 'turn.error'
  | 'message.started'
  | 'message.delta'
  | 'message.completed'
  | 'reasoning.started'
  | 'reasoning.summary.started'
  | 'reasoning.delta'
  | 'reasoning.completed'
  | 'tool.started'
  | 'tool.output.delta'
  | 'tool.completed'
  | 'file.patch.updated'
  | 'mcp.progress'
  | 'context.updated'
  | 'system.notice'

export type SolEventSource = 'pi' | (string & {})
export type SolItemStatus = 'inProgress' | 'completed' | 'error' | 'cancelled'

export interface SolAgentEventBase {
  protocol: SolAgentEventProtocol
  version: SolAgentEventVersion
  type: SolAgentEventType
  source: SolEventSource
  runId: string
  threadId: string
  turnId: string
  timestampMs: number
  raw?: unknown
}

export interface SolTurnStartedEvent extends SolAgentEventBase {
  type: 'turn.started'
}

export interface SolTurnCompletedEvent extends SolAgentEventBase {
  type: 'turn.completed'
  exitCode?: number
  result?: unknown
}

export interface SolTurnErrorEvent extends SolAgentEventBase {
  type: 'turn.error'
  error: {
    message: string
    code?: string
  }
}

export interface SolMessageStartedEvent extends SolAgentEventBase {
  type: 'message.started'
  itemId: string
  role: 'assistant'
}

export interface SolMessageDeltaEvent extends SolAgentEventBase {
  type: 'message.delta'
  itemId: string
  role: 'assistant'
  text: string
}

export interface SolMessageCompletedEvent extends SolAgentEventBase {
  type: 'message.completed'
  itemId: string
  role: 'assistant'
  text: string
}

export interface SolReasoningStartedEvent extends SolAgentEventBase {
  type: 'reasoning.started'
  itemId: string
  channel?: 'summary' | 'detail'
}

export interface SolReasoningSummaryStartedEvent extends SolAgentEventBase {
  type: 'reasoning.summary.started'
  itemId: string
  summaryIndex: number
}

export interface SolReasoningDeltaEvent extends SolAgentEventBase {
  type: 'reasoning.delta'
  itemId: string
  text: string
  channel: 'summary' | 'detail'
  summaryIndex?: number
  contentIndex?: number
}

export interface SolReasoningCompletedEvent extends SolAgentEventBase {
  type: 'reasoning.completed'
  itemId: string
}

export interface SolToolDescriptor {
  id: string
  name: string
  label: string
  kind: ToolKind
  protocol: ToolProtocol
  args?: Record<string, unknown>
  command?: string
  cwd?: string
  isExploreLike: boolean
  mcp?: {
    serverId: string
    toolName: string
  }
}

export interface SolToolStartedEvent extends SolAgentEventBase {
  type: 'tool.started'
  itemId: string
  tool: SolToolDescriptor
}

export interface SolToolOutputDeltaEvent extends SolAgentEventBase {
  type: 'tool.output.delta'
  itemId: string
  tool: SolToolDescriptor
  text: string
  stream?: 'stdout' | 'stderr' | 'log'
}

export interface SolToolCompletedEvent extends SolAgentEventBase {
  type: 'tool.completed'
  itemId: string
  tool: SolToolDescriptor
  status: Extract<SolItemStatus, 'completed' | 'error' | 'cancelled'>
  result?: unknown
}

export interface SolFileChange {
  path: string
  kind: 'add' | 'modify' | 'delete'
  patch?: string
  linesAdded?: number
  linesRemoved?: number
}

export interface SolFilePatchUpdatedEvent extends SolAgentEventBase {
  type: 'file.patch.updated'
  itemId: string
  tool: SolToolDescriptor
  file: SolFileChange
}

export interface SolMcpProgressEvent extends SolAgentEventBase {
  type: 'mcp.progress'
  itemId: string
  tool: SolToolDescriptor
  message: string
}

export interface SolContextUpdatedEvent extends SolAgentEventBase {
  type: 'context.updated'
  usedTokens?: number
  maxTokens?: number
  inputTokens?: number
  outputTokens?: number
  cachedTokens?: number
}

export interface SolSystemNoticeEvent extends SolAgentEventBase {
  type: 'system.notice'
  level: 'info' | 'warning' | 'error'
  message: string
  display?: 'notice' | 'status'
  presentation?: 'stopped' | 'provider-backoff' | 'steering' | 'steer-anchor'
  details?: Record<string, unknown>
}

export type SolAgentEvent =
  | SolTurnStartedEvent
  | SolTurnCompletedEvent
  | SolTurnErrorEvent
  | SolMessageStartedEvent
  | SolMessageDeltaEvent
  | SolMessageCompletedEvent
  | SolReasoningStartedEvent
  | SolReasoningSummaryStartedEvent
  | SolReasoningDeltaEvent
  | SolReasoningCompletedEvent
  | SolToolStartedEvent
  | SolToolOutputDeltaEvent
  | SolToolCompletedEvent
  | SolFilePatchUpdatedEvent
  | SolMcpProgressEvent
  | SolContextUpdatedEvent
  | SolSystemNoticeEvent

export function createSolAgentEventBase(
  input: Omit<SolAgentEventBase, 'protocol' | 'version'>,
): SolAgentEventBase {
  return {
    protocol: SOL_AGENT_EVENT_PROTOCOL,
    version: SOL_AGENT_EVENT_VERSION,
    ...input,
  }
}

export function projectSolAgentEventsToAgentEvents(events: SolAgentEvent[]): AgentEvent[] {
  return events.flatMap((event) => projectSolAgentEventToAgentEvents(event))
}

export function projectSolAgentEventToAgentEvents(event: SolAgentEvent): AgentEvent[] {
  switch (event.type) {
    case 'turn.started':
    case 'message.started':
    case 'reasoning.summary.started':
      return []

    case 'context.updated': {
      const context: AgentContextEvent = {
        type: 'context',
        subtype: 'updated',
        runId: event.runId,
        timestampMs: event.timestampMs,
        usedTokens: event.usedTokens,
        maxTokens: event.maxTokens,
        inputTokens: event.inputTokens,
        outputTokens: event.outputTokens,
        cachedTokens: event.cachedTokens,
        contextSource: 'provider',
        raw: event,
        __adapter: event.source,
      }
      return [context]
    }

    case 'turn.completed': {
      const result: AgentResultEvent = {
        type: 'result',
        runId: event.runId,
        timestampMs: event.timestampMs,
        exitCode: event.exitCode ?? 0,
        raw: event,
        __adapter: event.source,
      }
      return [result]
    }

    case 'turn.error': {
      const error: AgentErrorEvent = {
        type: 'error',
        runId: event.runId,
        timestampMs: event.timestampMs,
        message: event.error.message,
        raw: event,
        __adapter: event.source,
      }
      return [error]
    }

    case 'system.notice':
      return [{
        type: 'system',
        runId: event.runId,
        timestampMs: event.timestampMs,
        level: event.level,
        message: event.message,
        display: event.display,
        presentation: event.presentation,
        details: event.details,
        raw: event,
        __adapter: event.source,
      }]

    case 'message.delta': {
      if (!event.text || event.text.trim().toLowerCase() === 'none') return []
      const assistant: AgentAssistantEvent = {
        type: 'assistant',
        runId: event.runId,
        timestampMs: event.timestampMs,
        text: event.text,
        modelCallId: event.itemId,
        isFinal: false,
        raw: event,
        __adapter: event.source,
      }
      return [assistant]
    }

    case 'message.completed': {
      if (!event.text || event.text.trim().toLowerCase() === 'none') return []
      const assistant: AgentAssistantEvent = {
        type: 'assistant',
        runId: event.runId,
        timestampMs: event.timestampMs,
        text: event.text,
        modelCallId: event.itemId,
        isFinal: true,
        raw: event,
        __adapter: event.source,
      }
      return [assistant]
    }

    case 'reasoning.started': {
      const thinking: AgentThinkingEvent = {
        type: 'thinking',
        subtype: 'started',
        runId: event.runId,
        timestampMs: event.timestampMs,
        text: '',
        raw: event,
        __adapter: event.source,
      }
      return [thinking]
    }

    case 'reasoning.delta': {
      if (!event.text) return []
      const thinking: AgentThinkingEvent = {
        type: 'thinking',
        subtype: 'delta',
        runId: event.runId,
        timestampMs: event.timestampMs,
        text: event.text,
        raw: event,
        __adapter: event.source,
      }
      return [thinking]
    }

    case 'reasoning.completed':
      return []

    case 'tool.started':
      return [projectSolToolEvent(event, 'started')]

    case 'tool.output.delta': {
      if (!event.text) return []
      return [projectSolToolEvent(event, 'streaming', event.text)]
    }

    case 'file.patch.updated':
      return [projectSolFilePatchEvent(event)]

    case 'mcp.progress': {
      if (!event.message) return []
      return [projectSolToolEvent(event, 'streaming', event.message)]
    }

    case 'tool.completed':
      return [projectSolToolEvent(
        event,
        event.status === 'cancelled' ? 'cancelled' : 'completed',
        undefined,
        event.result,
      )]
  }
}

function toolMetadata(tool: SolToolDescriptor): ToolMetadata {
  return {
    kind: tool.kind,
    protocol: tool.protocol,
    isExploreLike: tool.isExploreLike,
    ...(tool.command ? { command: tool.command } : {}),
    ...(tool.mcp ? { mcp: tool.mcp } : {}),
  }
}

function projectSolToolEvent(
  event: SolToolStartedEvent | SolToolOutputDeltaEvent | SolToolCompletedEvent | SolMcpProgressEvent,
  subtype: AgentToolCallEvent['subtype'],
  streamingOutput?: string,
  result?: unknown,
): AgentToolCallEvent {
  return {
    type: 'tool_call',
    subtype,
    runId: event.runId,
    timestampMs: event.timestampMs,
    callId: event.itemId,
    toolName: event.tool.name,
    toolLabel: event.tool.label,
    args: event.tool.args,
    ...(streamingOutput ? { streamingOutput } : {}),
    ...(result === undefined ? {} : { result: toAgentToolResult(event.tool, result, event.type === 'tool.completed' ? event.status : undefined) }),
    raw: event,
    __adapter: event.source,
    tool: toolMetadata(event.tool),
  }
}

function projectSolFilePatchEvent(event: SolFilePatchUpdatedEvent): AgentToolCallEvent {
  return {
    type: 'tool_call',
    subtype: 'streaming',
    runId: event.runId,
    timestampMs: event.timestampMs,
    callId: event.itemId,
    toolName: event.tool.name,
    toolLabel: event.tool.label,
    args: { ...(event.tool.args ?? {}), path: event.file.path },
    streamingOutput: event.file.patch ?? '',
    raw: event,
    __adapter: event.source,
    tool: toolMetadata(event.tool),
  }
}

function toAgentToolResult(
  tool: SolToolDescriptor,
  result: unknown,
  status?: SolToolCompletedEvent['status'],
): AgentToolCallEvent['result'] {
  if (status && status !== 'completed') {
    return { error: result }
  }

  if (tool.protocol === 'bash' || tool.kind === 'terminal') {
    const text = typeof result === 'string'
      ? result
      : typeof result === 'object' && result
        ? String((result as { stdout?: unknown; output?: unknown }).stdout ?? (result as { output?: unknown }).output ?? '')
        : ''
    return {
      success: {
        command: tool.command ?? '',
        stdout: text,
        stderr: typeof result === 'object' && result ? String((result as { stderr?: unknown }).stderr ?? '') : '',
        exitCode: typeof result === 'object' && result && typeof (result as { exitCode?: unknown }).exitCode === 'number'
          ? (result as { exitCode: number }).exitCode
          : 0,
      },
    }
  }

  return { success: result }
}
