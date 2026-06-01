/**
 * Tests for ClaudeCodeAdapter normalization logic
 * (lib/chat/agent/adapters/claude-code.ts)
 *
 * Uses a real adapter instance — no mocks needed.
 *
 * Covers:
 * - canHandle: multi-priority detection (explicit __adapter, message.content, session_id/uuid)
 * - normalizeEvent / normalizeAssistantEvent: text, tool_use, thinking blocks
 * - extractRawEvents: single-block passthrough, multi-block flattening
 * - resolveRunId: inspector_run_id > session_id > 'default'
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { ClaudeCodeAdapter, CLAUDE_CODE_ADAPTER_ID } from '../claude-code'

let adapter: ClaudeCodeAdapter

beforeEach(() => {
  adapter = new ClaudeCodeAdapter()
})

// ============================================================================
// canHandle
// ============================================================================

describe('canHandle', () => {
  describe('Priority 1: __adapter field', () => {
    it('returns true when __adapter === "claude-code"', () => {
      expect(adapter.canHandle({ __adapter: 'claude-code' })).toBe(true)
    })

    it('returns false for a different __adapter value', () => {
      expect(adapter.canHandle({ __adapter: 'cursor' })).toBe(false)
    })
  })

  describe('Priority 2: message.content array + valid type', () => {
    it('returns true for assistant event with message.content array', () => {
      expect(adapter.canHandle({
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'hello' }] },
      })).toBe(true)
    })

    it('returns true for user event with message.content array', () => {
      expect(adapter.canHandle({
        type: 'user',
        message: { content: [{ type: 'tool_result', tool_use_id: 'x', content: '' }] },
      })).toBe(true)
    })

    it('returns false when message.content is not an array', () => {
      expect(adapter.canHandle({
        type: 'assistant',
        message: { content: 'just a string' },
      })).toBe(false)
    })

    it('returns false when type is invalid', () => {
      expect(adapter.canHandle({
        type: 'delta',
        message: { content: [{ type: 'text', text: 'hello' }] },
      })).toBe(false)
    })
  })

  describe('Priority 3: session_id or uuid + valid type', () => {
    it('returns true with session_id and valid type', () => {
      expect(adapter.canHandle({
        type: 'system',
        session_id: 'sess-123',
      })).toBe(true)
    })

    it('returns true with uuid and valid type', () => {
      expect(adapter.canHandle({
        type: 'result',
        uuid: 'uuid-456',
      })).toBe(true)
    })

    it('returns false with valid type but no session_id or uuid', () => {
      expect(adapter.canHandle({
        type: 'system',
      })).toBe(false)
    })
  })

  describe('Rejection cases', () => {
    it('returns false for null', () => {
      expect(adapter.canHandle(null)).toBe(false)
    })

    it('returns false for non-object', () => {
      expect(adapter.canHandle('string')).toBe(false)
      expect(adapter.canHandle(42)).toBe(false)
    })

    it('returns false for empty object', () => {
      expect(adapter.canHandle({})).toBe(false)
    })

    it('returns false for missing type', () => {
      expect(adapter.canHandle({ session_id: 'abc' })).toBe(false)
    })

    it('returns false for invalid type string', () => {
      expect(adapter.canHandle({
        type: 'stream_event',
        session_id: 'abc',
      })).toBe(false)
    })
  })
})

// ============================================================================
// normalizeEvent — assistant events
// ============================================================================

describe('normalizeEvent — assistant', () => {
  it('normalizes text block to AgentAssistantEvent', () => {
    const raw = {
      type: 'assistant',
      session_id: 'sess-1',
      inspector_run_id: 'run-1',
      message: {
        id: 'msg-1',
        role: 'assistant',
        content: [{ type: 'text', text: 'Hello world' }],
      },
    }

    const result = adapter.normalizeEvent(raw)

    expect(result).not.toBeNull()
    expect(result!.type).toBe('assistant')
    expect((result as any).text).toBe('Hello world')
    expect((result as any).modelCallId).toBe('msg-1')
    expect((result as any).isFinal).toBe(false)
  })

  it('marks as final when usage stats are present', () => {
    const raw = {
      type: 'assistant',
      session_id: 'sess-1',
      inspector_run_id: 'run-1',
      message: {
        id: 'msg-1',
        role: 'assistant',
        content: [{ type: 'text', text: 'Done' }],
        usage: { input_tokens: 100, output_tokens: 50 },
      },
    }

    const result = adapter.normalizeEvent(raw)

    expect(result).not.toBeNull()
    expect(result!.type).toBe('assistant')
    expect((result as any).isFinal).toBe(true)
  })

  it('normalizes tool_use block to AgentToolCallEvent with started subtype', () => {
    const raw = {
      type: 'assistant',
      session_id: 'sess-1',
      inspector_run_id: 'run-1',
      message: {
        role: 'assistant',
        content: [{
          type: 'tool_use',
          id: 'call-1',
          name: 'Read',
          input: { file_path: '/src/index.ts' },
        }],
      },
    }

    const result = adapter.normalizeEvent(raw)

    expect(result).not.toBeNull()
    expect(result!.type).toBe('tool_call')
    expect((result as any).subtype).toBe('started')
    expect((result as any).callId).toBe('call-1')
    expect((result as any).toolName).toBe('Read')
    expect((result as any).args).toEqual({ file_path: '/src/index.ts' })
  })

  it('normalizes thinking block to AgentThinkingEvent', () => {
    const raw = {
      type: 'assistant',
      session_id: 'sess-1',
      inspector_run_id: 'run-1',
      message: {
        role: 'assistant',
        content: [{ type: 'thinking', thinking: 'Let me analyze this...' }],
      },
    }

    const result = adapter.normalizeEvent(raw)

    expect(result).not.toBeNull()
    expect(result!.type).toBe('thinking')
    expect((result as any).subtype).toBe('delta')
    expect((result as any).text).toBe('Let me analyze this...')
  })

  it('returns null for empty content', () => {
    const raw = {
      type: 'assistant',
      session_id: 'sess-1',
      inspector_run_id: 'run-1',
      message: {
        role: 'assistant',
        content: [],
      },
    }

    const result = adapter.normalizeEvent(raw)
    expect(result).toBeNull()
  })

  it('returns null for missing content', () => {
    const raw = {
      type: 'assistant',
      session_id: 'sess-1',
      inspector_run_id: 'run-1',
      message: {
        role: 'assistant',
      },
    }

    const result = adapter.normalizeEvent(raw)
    expect(result).toBeNull()
  })

  it('processes first relevant block when multiple are present', () => {
    const raw = {
      type: 'assistant',
      session_id: 'sess-1',
      inspector_run_id: 'run-1',
      message: {
        role: 'assistant',
        content: [
          { type: 'text', text: 'First text' },
          { type: 'tool_use', id: 'call-2', name: 'Write', input: {} },
        ],
      },
    }

    const result = adapter.normalizeEvent(raw)

    // Should return the first block (text)
    expect(result).not.toBeNull()
    expect(result!.type).toBe('assistant')
    expect((result as any).text).toBe('First text')
  })
})

// ============================================================================
// normalizeEvent — system events
// ============================================================================

describe('normalizeEvent — system', () => {
  it('returns null (system events are suppressed)', () => {
    const raw = {
      type: 'system',
      session_id: 'sess-1',
      cwd: '/project',
      tools: ['Read', 'Write'],
    }

    const result = adapter.normalizeEvent(raw)
    expect(result).toBeNull()
  })
})

// ============================================================================
// normalizeEvent — result events
// ============================================================================

describe('normalizeEvent — result', () => {
  it('normalizes success result to AgentResultEvent', () => {
    const raw = {
      type: 'result',
      session_id: 'sess-1',
      inspector_run_id: 'run-1',
      is_error: false,
      duration_ms: 5000,
    }

    const result = adapter.normalizeEvent(raw)

    expect(result).not.toBeNull()
    expect(result!.type).toBe('result')
    expect((result as any).exitCode).toBe(0)
  })

  it('normalizes error result with message to AgentErrorEvent', () => {
    const raw = {
      type: 'result',
      session_id: 'sess-1',
      inspector_run_id: 'run-1',
      is_error: true,
      result: 'Something went wrong',
    }

    const result = adapter.normalizeEvent(raw)

    expect(result).not.toBeNull()
    expect(result!.type).toBe('error')
    expect((result as any).message).toBe('Something went wrong')
  })

  it('normalizes error result without message to AgentResultEvent', () => {
    const raw = {
      type: 'result',
      session_id: 'sess-1',
      inspector_run_id: 'run-1',
      is_error: true,
    }

    const result = adapter.normalizeEvent(raw)

    expect(result).not.toBeNull()
    expect(result!.type).toBe('result')
    expect((result as any).exitCode).toBe(1)
  })
})

// ============================================================================
// normalizeEvent — unknown type
// ============================================================================

describe('normalizeEvent — unknown', () => {
  it('returns AgentUnknownEvent for unrecognized type', () => {
    const raw = {
      type: 'custom_event',
      session_id: 'sess-1',
      __adapter: 'claude-code',
    }

    const result = adapter.normalizeEvent(raw)

    expect(result).not.toBeNull()
    expect(result!.type).toBe('unknown')
    expect((result as any).originalType).toBe('custom_event')
  })
})

// ============================================================================
// extractRawEvents
// ============================================================================

describe('extractRawEvents', () => {
  function makeMessage(parts: Array<{ type: string; data?: unknown; text?: string }>): any {
    return {
      role: 'assistant',
      parts,
    }
  }

  it('extracts single-block message as-is', () => {
    const msg = makeMessage([{
      type: 'data-agentEvent',
      data: {
        type: 'assistant',
        session_id: 'sess-1',
        message: {
          content: [{ type: 'text', text: 'hello' }],
        },
      },
    }])

    const events = adapter.extractRawEvents([msg])
    expect(events).toHaveLength(1)
    expect(events[0].type).toBe('assistant')
  })

  it('flattens multi-block message into separate events', () => {
    const msg = makeMessage([{
      type: 'data-agentEvent',
      data: {
        type: 'assistant',
        session_id: 'sess-1',
        message: {
          content: [
            { type: 'text', text: 'thinking...' },
            { type: 'tool_use', id: 'call-1', name: 'Read', input: {} },
          ],
        },
      },
    }])

    const events = adapter.extractRawEvents([msg])
    expect(events).toHaveLength(2)

    // First event should have only the text block
    expect(events[0].message?.content).toHaveLength(1)
    expect(events[0].message!.content![0].type).toBe('text')

    // Second event should have only the tool_use block
    expect(events[1].message?.content).toHaveLength(1)
    expect(events[1].message!.content![0].type).toBe('tool_use')
  })

  it('filters out non-Claude events', () => {
    const msg = makeMessage([
      {
        type: 'data-agentEvent',
        data: {
          type: 'custom-cursor-event',
          // No session_id, no __adapter — not Claude
        },
      },
      {
        type: 'data-agentEvent',
        data: {
          type: 'assistant',
          session_id: 'sess-1',
          message: { content: [{ type: 'text', text: 'ok' }] },
        },
      },
    ])

    const events = adapter.extractRawEvents([msg])
    expect(events).toHaveLength(1)
    expect(events[0].type).toBe('assistant')
  })

  it('skips non-agentEvent parts', () => {
    const msg = makeMessage([
      { type: 'text', text: 'user message' },
      {
        type: 'data-agentEvent',
        data: {
          type: 'result',
          session_id: 'sess-1',
          is_error: false,
        },
      },
    ])

    const events = adapter.extractRawEvents([msg])
    expect(events).toHaveLength(1)
    expect(events[0].type).toBe('result')
  })

  it('returns empty array for messages with no agent events', () => {
    const msg = makeMessage([
      { type: 'text', text: 'just text' },
    ])

    const events = adapter.extractRawEvents([msg])
    expect(events).toHaveLength(0)
  })
})

// ============================================================================
// resolveRunId
// ============================================================================

describe('resolveRunId', () => {
  it('prefers inspector_run_id', () => {
    expect(adapter.resolveRunId({
      inspector_run_id: 'run-abc',
      session_id: 'sess-xyz',
    })).toBe('run-abc')
  })

  it('falls back to session_id', () => {
    expect(adapter.resolveRunId({
      session_id: 'sess-xyz',
    })).toBe('sess-xyz')
  })

  it('defaults to "default" when neither is present', () => {
    expect(adapter.resolveRunId({})).toBe('default')
  })

  it('uses "default" when inspector_run_id is not a string', () => {
    expect(adapter.resolveRunId({
      inspector_run_id: 123,
    })).toBe('default')
  })
})

// ============================================================================
// Tool result normalization (tool_result in user messages)
// ============================================================================

describe('normalizeEvent — user (tool_result)', () => {
  it('normalizes tool_result to completed AgentToolCallEvent', () => {
    // First, emit a tool_use so the adapter tracks the call
    adapter.normalizeEvent({
      type: 'assistant',
      session_id: 'sess-1',
      inspector_run_id: 'run-1',
      message: {
        content: [{
          type: 'tool_use',
          id: 'call-100',
          name: 'Read',
          input: { file_path: '/src/foo.ts' },
        }],
      },
    })

    // Now normalize the tool_result
    const raw = {
      type: 'user',
      session_id: 'sess-1',
      inspector_run_id: 'run-1',
      message: {
        role: 'user',
        content: [{
          type: 'tool_result',
          tool_use_id: 'call-100',
          content: 'file contents here',
          is_error: false,
        }],
      },
    }

    const result = adapter.normalizeEvent(raw)

    expect(result).not.toBeNull()
    expect(result!.type).toBe('tool_call')
    expect((result as any).subtype).toBe('completed')
    expect((result as any).callId).toBe('call-100')
    expect((result as any).toolName).toBe('Read')
  })
})

// ============================================================================
// Adapter metadata
// ============================================================================

describe('adapter metadata', () => {
  it('has correct meta fields', () => {
    expect(adapter.meta.id).toBe('claude-code')
    expect(adapter.meta.name).toBe('Claude Code')
    expect(adapter.meta.version).toBeDefined()
  })

  it('CLAUDE_CODE_ADAPTER_ID constant matches meta.id', () => {
    expect(CLAUDE_CODE_ADAPTER_ID).toBe('claude-code')
    expect(CLAUDE_CODE_ADAPTER_ID).toBe(adapter.meta.id)
  })
})
