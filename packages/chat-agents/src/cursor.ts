/**
 * Cursor Agent Adapter
 * 
 * Adapter for the cursor-agent CLI tool.
 * Normalizes cursor-agent events to the standard AgentEvent format.
 */

import type { ChatMessageLike, SystemNoticeLevel } from '@inspector/contracts'
import { BaseAgentAdapter } from '@inspector/chat-core'

/** Wire-shape Cursor agent event (inlined from inspector/app/lib/ai/cursor-agent-types). */
export type CursorAgentEvent = {
  type: string
  subtype?: string
  call_id?: string
  session_id?: string
  runId?: string
  model_call_id?: string
  timestamp_ms?: number
  inspector_run_id?: string
  message?: {
    role?: string
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    content?: Array<{ type: string; text?: string;[k: string]: any }>
    model_call_id?: string
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tool_call?: Record<string, any>
  text?: string
  error?: string
  exitCode?: number
}
import type {
  AgentEvent,
  AgentAdapterMeta,
  AgentThinkingEvent,
  AgentAssistantEvent,
  AgentToolCallEvent,
  AgentResultEvent,
  AgentSystemEvent,
  AgentErrorEvent,
  AgentLogEvent,
  ToolKind,
} from '@inspector/chat-core'

// ============================================================================
// Constants
// ============================================================================

/**
 * Mapping from cursor-agent tool keys to tool kinds
 */
const CURSOR_TOOL_KEY_TO_KIND: Record<string, ToolKind> = {
  grepToolCall: 'grep',
  readToolCall: 'read',
  editToolCall: 'edit',
  writeToolCall: 'write',
  lsToolCall: 'ls',
  globToolCall: 'ls',
  terminalToolCall: 'terminal',
  browserToolCall: 'browser',
  webSearchToolCall: 'search',
}

/**
 * Labels for cursor-agent tool kinds
 */
const CURSOR_TOOL_LABELS: Record<ToolKind, string> = {
  grep: 'Grepping',
  read: 'Reading',
  edit: 'Editing',
  write: 'Writing',
  ls: 'Listing',
  terminal: 'Running command',
  browser: 'Browsing',
  search: 'Searching',
  todos: 'Planning',
  subagent: 'Running subagent',
  compaction: 'Compacting context',
  skill: 'Loading skill',
  plan: 'Planning',
  question: 'Asking a question',
  unknown: 'Running tool',
}

// ============================================================================
// Adapter Implementation
// ============================================================================

export class CursorAgentAdapter extends BaseAgentAdapter {
  readonly meta: AgentAdapterMeta = {
    id: 'cursor',
    name: 'Cursor Agent',
    description: 'Adapter for the cursor-agent CLI',
    version: '1.0.0',
  }

  /**
   * Check if this adapter can handle a raw event
   * 
   * We specifically exclude Claude Code events which have:
   * - An explicit __adapter field set to 'claude-code'
   * - A nested `message.content` array structure (Claude Code API format)
   * - A uuid field (Claude-specific)
   * - A session_id without Cursor-specific markers
   */
  canHandle(rawEvent: unknown): boolean {
    if (!rawEvent || typeof rawEvent !== 'object') return false
    const evt = rawEvent as Record<string, unknown>
    
    // Since we now normalize at write time (not read time), we trust events
    // that come through the cursor-agent-adapter pipeline.
    // Just check for valid event structure.
    
    // Must have a valid type string
    if (typeof evt.type !== 'string') {
      return false
    }
    
    // Accept common cursor-agent event types
    const validTypes = ['thinking', 'assistant', 'tool_call', 'result', 'system', 'error', 'log', 'user']
    return validTypes.includes(evt.type) || evt.inspector_run_id !== undefined
  }

  /**
   * Extract raw events from messages
   * Extract from all messages to ensure complete event coverage
   */
  extractRawEvents(messages: ChatMessageLike[]): CursorAgentEvent[] {
    const events: CursorAgentEvent[] = []
    for (const message of messages) {
      for (const part of message.parts) {
        if (part.type === 'data-agentEvent' && 'data' in part) {
          const data = part.data as CursorAgentEvent
          // Only include events that this adapter can handle
          if (this.canHandle(data)) {
            events.push(data)
          }
        }
      }
    }
    return events
  }

  /**
   * Resolve the run ID from a cursor event
   */
  resolveRunId(rawEvent: unknown): string {
    const evt = rawEvent as CursorAgentEvent
    return evt.inspector_run_id ?? evt.runId ?? evt.session_id ?? 'default'
  }

  /**
   * Normalize a cursor event to the standard format
   */
  normalizeEvent(rawEvent: unknown): AgentEvent | null {
    if (!this.canHandle(rawEvent)) return null

    const evt = rawEvent as CursorAgentEvent
    const runId = this.resolveRunId(evt)
    const timestampMs = evt.timestamp_ms

    switch (evt.type) {
      case 'thinking':
        return this.normalizeThinkingEvent(evt, runId, timestampMs)

      case 'assistant':
        return this.normalizeAssistantEvent(evt, runId, timestampMs)

      case 'tool_call':
        return this.normalizeToolCallEvent(evt, runId, timestampMs)

      case 'result':
        return this.normalizeResultEvent(evt, runId, timestampMs)

      case 'system':
        return this.normalizeSystemEvent(evt, runId, timestampMs)

      case 'error':
        return this.normalizeErrorEvent(evt, runId, timestampMs)

      case 'log':
        return this.normalizeLogEvent(evt, runId, timestampMs)

      default:
        return {
          type: 'unknown',
          runId,
          timestampMs,
          originalType: evt.type,
          raw: evt,
        }
    }
  }

  /**
   * Get tool kind from cursor tool key
   */
  getToolKind(toolName: string): ToolKind {
    return CURSOR_TOOL_KEY_TO_KIND[toolName] ?? super.getToolKind(toolName)
  }

  /**
   * Get tool label for cursor tools
   */
  getToolLabel(toolName: string, kind: ToolKind): string {
    return CURSOR_TOOL_LABELS[kind] ?? toolName ?? 'Tool'
  }

  // ============================================================================
  // Private Normalization Methods
  // ============================================================================

  private normalizeThinkingEvent(
    evt: CursorAgentEvent,
    runId: string,
    timestampMs?: number
  ): AgentThinkingEvent {
    return {
      type: 'thinking',
      subtype: evt.subtype === 'completed' ? 'completed' : 'delta',
      runId,
      timestampMs,
      text: evt.text ?? '',
      raw: evt,
    }
  }

  private normalizeAssistantEvent(
    evt: CursorAgentEvent,
    runId: string,
    timestampMs?: number
  ): AgentAssistantEvent | null {
    const text = this.extractAssistantText(evt)
    if (!text) return null

    const modelCallId = evt.model_call_id ?? evt.message?.model_call_id

    return {
      type: 'assistant',
      runId,
      timestampMs,
      text,
      modelCallId,
      isFinal: !!modelCallId,
      raw: evt,
    }
  }

  private normalizeToolCallEvent(
    evt: CursorAgentEvent,
    runId: string,
    timestampMs?: number
  ): AgentToolCallEvent {
    const toolKey = this.detectToolKey(evt.tool_call)
    const callId = evt.call_id ?? toolKey ?? `tool-${Date.now()}`
    const kind = this.getToolKind(toolKey ?? '')
    const label = this.getToolLabel(toolKey ?? '', kind)

    const payload = toolKey ? evt.tool_call?.[toolKey] : evt.tool_call

    return {
      type: 'tool_call',
      subtype: evt.subtype === 'completed' ? 'completed' : 'started',
      runId,
      timestampMs,
      callId,
      toolName: toolKey ?? 'unknown',
      toolLabel: label,
      args: payload?.args,
      result: evt.subtype === 'completed' ? payload?.result : undefined,
      raw: evt,
    }
  }

  private normalizeResultEvent(
    evt: CursorAgentEvent,
    runId: string,
    timestampMs?: number
  ): AgentResultEvent {
    return {
      type: 'result',
      runId,
      timestampMs,
      exitCode: evt.exitCode,
      raw: evt,
    }
  }

  private normalizeSystemEvent(
    evt: CursorAgentEvent,
    runId: string,
    timestampMs?: number
  ): AgentSystemEvent | null {
    const message = this.extractSystemMessage(evt)
    if (!message) return null

    const lower = message.toLowerCase()
    const level: SystemNoticeLevel = lower.includes('error')
      ? 'error'
      : lower.includes('warn')
        ? 'warning'
        : 'info'

    return {
      type: 'system',
      runId,
      timestampMs,
      level,
      message,
      raw: evt,
    }
  }

  private normalizeErrorEvent(
    evt: CursorAgentEvent,
    runId: string,
    timestampMs?: number
  ): AgentErrorEvent | null {
    if (!evt.error) return null

    return {
      type: 'error',
      runId,
      timestampMs,
      message: evt.error,
      raw: evt,
    }
  }

  private normalizeLogEvent(
    evt: CursorAgentEvent,
    runId: string,
    timestampMs?: number
  ): AgentLogEvent | null {
    if (!evt.text) return null

    return {
      type: 'log',
      runId,
      timestampMs,
      text: evt.text,
      source: evt.subtype ?? 'stdout',
      raw: evt,
    }
  }

  // ============================================================================
  // Helper Methods
  // ============================================================================

  private detectToolKey(toolCall?: Record<string, unknown>): string | undefined {
    if (!toolCall) return undefined
    return Object.keys(toolCall).find((key) => key.endsWith('ToolCall'))
  }

  private extractAssistantText(evt: CursorAgentEvent): string {
    // Check for direct text property first (common Cursor format)
    if (typeof evt.text === 'string' && evt.text) {
      return evt.text
    }
    
    // Fall back to message.content array format
    const content = Array.isArray(evt.message?.content)
      ? evt.message?.content?.filter((part) => part?.type === 'text')
      : []
    if (!content?.length) {
      return ''
    }
    return content
      .map((part) => (typeof part.text === 'string' ? part.text : ''))
      .join('')
  }

  private extractSystemMessage(evt: CursorAgentEvent): string | undefined {
    const raw = (evt as Record<string, unknown>)?.message
    if (typeof raw === 'string') {
      return raw
    }
    if (raw && typeof raw === 'object') {
      const rawObj = raw as Record<string, unknown>
      if (Array.isArray(rawObj.content)) {
        return rawObj.content
          .map((entry: unknown) => {
            const e = entry as Record<string, unknown>
            return typeof e?.text === 'string' ? e.text : ''
          })
          .join(' ')
          .trim()
      }
      if (typeof rawObj.text === 'string') {
        return rawObj.text
      }
    }
    return undefined
  }
}

// Export singleton instance for convenience
export const cursorAdapter = new CursorAgentAdapter()

