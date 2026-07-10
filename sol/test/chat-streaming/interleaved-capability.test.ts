import test from 'node:test'
import assert from 'node:assert/strict'

import * as reducerModule from '../../../packages/chat-core/src/agent/sol-event-reducer.ts'
import * as canonicalModule from '../../../packages/chat-core/src/agent/canonical-sol-events.ts'
import type { CanonicalSolAgentEvent } from '../../../packages/chat-core/src/agent/canonical-sol-events.ts'
import type { ToolItem } from '../../../packages/chat-core/src/agent/output-types.ts'

const { SolAgentEventReducer } = (
  reducerModule as typeof reducerModule & { default?: typeof reducerModule }
).default ?? reducerModule
const { createCanonicalSolAgentEvent } = (
  canonicalModule as typeof canonicalModule & { default?: typeof canonicalModule }
).default ?? canonicalModule

function makeEvents(args: {
  source: string
  transcript?: { interleavedTools: string }
}): CanonicalSolAgentEvent[] {
  let seq = 0
  const event = (kind: string, payload: Record<string, unknown>): CanonicalSolAgentEvent =>
    createCanonicalSolAgentEvent({
      conversationId: 'conv-1',
      turnId: 'turn-1',
      seq: (seq += 1),
      runId: 'run-1',
      source: args.source,
      kind: kind as CanonicalSolAgentEvent['kind'],
      payload,
    })
  return [
    event('turn.started', {
      requestId: 'req-1',
      provider: args.source,
      ...(args.transcript ? { transcript: args.transcript } : {}),
    }),
    // An explore-like read followed by a plain generic tool: under 'all' the
    // generic tool is absorbed into the batch; under 'explore-and-edits' or
    // 'off' it renders standalone.
    event('tool.started', {
      toolId: 'read-1',
      toolName: 'acme_read',
      label: 'Reading data',
      tool: { kind: 'read', protocol: 'native', isExploreLike: true },
    }),
    event('tool.started', {
      toolId: 'gen-1',
      toolName: 'acme_generic',
      label: 'Doing something',
      tool: { kind: 'unknown', protocol: 'native', isExploreLike: false },
    }),
  ]
}

function standaloneToolIds(events: CanonicalSolAgentEvent[]): string[] {
  const reducer = new SolAgentEventReducer()
  const state = reducer.apply(events, { isStreaming: true })
  return state.agentItems
    .filter((item) => item.kind === 'tool')
    .map((item) => (item as ToolItem).callId)
}

test('declared "all" groups every tool, even from an unknown harness source', () => {
  const ids = standaloneToolIds(makeEvents({
    source: 'acme-harness',
    transcript: { interleavedTools: 'all' },
  }))
  assert.deepEqual(ids, [], 'both tools should be absorbed into the interleaved batch')
})

test('declared "explore-and-edits" keeps non-explore tools standalone', () => {
  const ids = standaloneToolIds(makeEvents({
    source: 'acme-harness',
    transcript: { interleavedTools: 'explore-and-edits' },
  }))
  assert.deepEqual(ids, ['gen-1'], 'only the generic tool should render standalone')
})

test('missing declaration falls back to the legacy source map (cursor → explore-and-edits)', () => {
  const ids = standaloneToolIds(makeEvents({ source: 'cursor' }))
  assert.deepEqual(ids, ['gen-1'])
})

test('missing declaration falls back to the legacy source map (codex → all)', () => {
  const ids = standaloneToolIds(makeEvents({ source: 'codex' }))
  assert.deepEqual(ids, [])
})

test('unknown source without a declaration gets no interleaved grouping', () => {
  const ids = standaloneToolIds(makeEvents({ source: 'acme-harness' }))
  assert.deepEqual(ids, ['read-1', 'gen-1'], 'both tools render standalone with grouping off')
})
