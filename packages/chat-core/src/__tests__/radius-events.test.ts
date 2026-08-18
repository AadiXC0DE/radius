import { describe, expect, it } from 'vitest'
import {
  RADIUS_AGENT_EVENT_PROTOCOL,
  RADIUS_AGENT_EVENT_VERSION,
  projectRadiusAgentEventsToAgentEvents,
  type RadiusAgentEvent,
} from '../index'

const base = {
  protocol: RADIUS_AGENT_EVENT_PROTOCOL,
  version: RADIUS_AGENT_EVENT_VERSION,
  source: 'pi',
  runId: 'run-1',
  threadId: 'thread-1',
  turnId: 'turn-1',
  timestampMs: 123,
} as const

describe('Radius agent events', () => {
  it('projects semantic Radius message and reasoning events to legacy AgentEvents', () => {
    const events: RadiusAgentEvent[] = [
      { ...base, type: 'turn.started' },
      { ...base, type: 'reasoning.started', itemId: 'reasoning-1', channel: 'summary' },
      { ...base, type: 'reasoning.delta', itemId: 'reasoning-1', channel: 'summary', text: 'Inspecting.' },
      { ...base, type: 'message.started', itemId: 'message-1', role: 'assistant' },
      { ...base, type: 'message.delta', itemId: 'message-1', role: 'assistant', text: 'Done.' },
      { ...base, type: 'message.completed', itemId: 'message-1', role: 'assistant', text: 'Done.' },
      { ...base, type: 'turn.completed', exitCode: 0 },
    ]

    const projected = projectRadiusAgentEventsToAgentEvents(events)

    expect(projected.map((event) => event.type)).toEqual([
      'thinking',
      'thinking',
      'assistant',
      'assistant',
      'result',
    ])
    expect(projected.every((event) => event.__adapter === 'pi')).toBe(true)
    expect(projected[0].raw).toMatchObject({ protocol: 'radius.agent.event', type: 'reasoning.started' })
  })

  it('preserves Radius tool metadata for renderer extensions', () => {
    const events: RadiusAgentEvent[] = [
      {
        ...base,
        type: 'tool.started',
        itemId: 'tool-1',
        tool: {
          id: 'tool-1',
          name: 'RadiusCommandExecution',
          label: 'Listing files',
          kind: 'terminal',
          protocol: 'bash',
          command: 'ls app',
          args: { command: 'ls app' },
          isExploreLike: true,
        },
      },
    ]

    const [projected] = projectRadiusAgentEventsToAgentEvents(events)

    expect(projected).toMatchObject({
      type: 'tool_call',
      toolName: 'RadiusCommandExecution',
      tool: {
        kind: 'terminal',
        protocol: 'bash',
        command: 'ls app',
        isExploreLike: true,
      },
    })
  })

  it('projects Radius context telemetry into provider-authoritative AgentEvents', () => {
    const [projected] = projectRadiusAgentEventsToAgentEvents([
      {
        ...base,
        type: 'context.updated',
        usedTokens: 182_000,
        maxTokens: 258_000,
        inputTokens: 181_000,
        outputTokens: 1_000,
        cachedTokens: 4_000,
      },
    ])

    expect(projected).toMatchObject({
      type: 'context',
      subtype: 'updated',
      runId: 'run-1',
      usedTokens: 182_000,
      maxTokens: 258_000,
      inputTokens: 181_000,
      outputTokens: 1_000,
      cachedTokens: 4_000,
      contextSource: 'provider',
      __adapter: 'pi',
    })
  })

  it('projects Radius bash completions into Codex command result shape', () => {
    const [projected] = projectRadiusAgentEventsToAgentEvents([
      {
        ...base,
        type: 'tool.completed',
        itemId: 'tool-1',
        status: 'completed',
        result: {
          command: 'cat package.json',
          stdout: '{ "name": "inspector" }',
          stderr: '',
          exitCode: 0,
        },
        tool: {
          id: 'tool-1',
          name: 'RadiusCommandExecution',
          label: 'Reading package.json',
          kind: 'read',
          protocol: 'bash',
          command: 'cat package.json',
          args: { command: 'cat package.json' },
          isExploreLike: true,
        },
      },
    ])

    expect(projected).toMatchObject({
      type: 'tool_call',
      subtype: 'completed',
      result: {
        success: {
          command: 'cat package.json',
          stdout: '{ "name": "inspector" }',
          stderr: '',
          exitCode: 0,
        },
      },
    })
  })

  it('keeps Radius tool errors as completed tool events with error payloads', () => {
    const [projected] = projectRadiusAgentEventsToAgentEvents([
      {
        ...base,
        type: 'tool.completed',
        itemId: 'tool-err',
        status: 'error',
        result: 'permission denied',
        tool: {
          id: 'tool-err',
          name: 'RadiusCommandExecution',
          label: 'Running command',
          kind: 'terminal',
          protocol: 'bash',
          command: 'cat secret',
          args: { command: 'cat secret' },
          isExploreLike: true,
        },
      },
    ])

    expect(projected).toMatchObject({
      type: 'tool_call',
      subtype: 'completed',
      result: { error: 'permission denied' },
    })
  })
})
