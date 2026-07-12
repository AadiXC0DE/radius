import test from 'node:test'
import assert from 'node:assert/strict'

import type { CanonicalSolAgentEvent } from '@inspector/chat-core'
// Import runtime values from source modules: tsx's ESM loader does not surface
// `export *`-re-exported values through the chat-core barrel (types resolve
// fine) — same dance as surface-reducer-dedup.test.ts.
import * as solEventReducerModule from '../../../packages/chat-core/src/agent/sol-event-reducer.ts'
import * as canonicalSolEventsModule from '../../../packages/chat-core/src/agent/canonical-sol-events.ts'
import * as backgroundTasksModule from '../../../packages/chat-ui/src/helpers/backgroundTasks.ts'

const solEventReducer = (
  solEventReducerModule as typeof solEventReducerModule & { default?: typeof solEventReducerModule }
).default ?? solEventReducerModule
const canonicalSolEvents = (
  canonicalSolEventsModule as typeof canonicalSolEventsModule & { default?: typeof canonicalSolEventsModule }
).default ?? canonicalSolEventsModule
const backgroundTasks = (
  backgroundTasksModule as typeof backgroundTasksModule & { default?: typeof backgroundTasksModule }
).default ?? backgroundTasksModule
const { SolAgentEventReducer } = solEventReducer
const { createCanonicalSolAgentEvent } = canonicalSolEvents
const { collectRunningBackgroundTasks } = backgroundTasks

// The background-tasks strip renders whatever this collector finds, so pin the
// full data path it depends on: a canonical `tool.started` carrying
// `tool.background` (the shape claude-code-canonical-events' toolEvent emits
// for a `run_in_background` launch) must survive the reducer/processor into an
// AgentRunEntry item the collector reports — and a later turn's completion of
// the SAME row (background completions arrive turns later) must clear it.

function event(args: {
  turnId: string
  seq: number
  kind: CanonicalSolAgentEvent['kind']
  status?: CanonicalSolAgentEvent['status']
  payload?: Record<string, unknown>
  createdAt: number
  runId?: string
}): CanonicalSolAgentEvent {
  return createCanonicalSolAgentEvent({
    conversationId: 'conversation-strip',
    turnId: args.turnId,
    seq: args.seq,
    kind: args.kind,
    ...(args.status ? { status: args.status } : {}),
    source: 'claude-code',
    runId: args.runId ?? `run-${args.turnId}`,
    payload: args.payload ?? {},
    createdAt: args.createdAt,
  })
}

function backgroundToolPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    toolId: 'bash-strip-1',
    toolName: 'Bash',
    label: 'Running in background: pnpm dev',
    labelAuthoritative: true,
    args: { command: 'pnpm dev', run_in_background: true, backgroundTaskId: 'task-strip-1' },
    tool: { kind: 'command', background: true },
    kind: 'command',
    ...overrides,
  }
}

test('a running background command survives the pipeline into the strip collector', () => {
  const reducer = new SolAgentEventReducer()
  const state = reducer.apply([
    event({ turnId: 'turn-1', seq: 1, kind: 'turn.started', createdAt: 1 }),
    event({ turnId: 'turn-1', seq: 2, kind: 'tool.started', status: 'running', payload: backgroundToolPayload(), createdAt: 2 }),
    event({ turnId: 'turn-1', seq: 3, kind: 'message.delta', payload: { itemId: 'assistant-1', text: 'Started the dev server.' }, createdAt: 3 }),
    event({ turnId: 'turn-1', seq: 4, kind: 'turn.completed', payload: { exitCode: 0 }, createdAt: 4 }),
  ], { isStreaming: false })

  const tasks = collectRunningBackgroundTasks(state.agentRuns)
  assert.equal(tasks.length, 1, 'the running background command is collected')
  assert.equal(tasks[0].label, 'Running in background: pnpm dev')
  assert.equal(tasks[0].isSubagent, false)
  assert.equal(tasks[0].taskId, 'task-strip-1', 'the stamped SDK task id rides through for the stop affordance')
  assert.equal(tasks[0].detail, 'pnpm dev')
})

test('a later turn completing the row clears it; the wait row never counts', () => {
  const reducer = new SolAgentEventReducer()
  reducer.apply([
    event({ turnId: 'turn-1', seq: 1, kind: 'turn.started', createdAt: 1 }),
    event({ turnId: 'turn-1', seq: 2, kind: 'tool.started', status: 'running', payload: backgroundToolPayload(), createdAt: 2 }),
    // The trailing background-wait row is hold presentation, not a task.
    event({
      turnId: 'turn-1',
      seq: 3,
      kind: 'tool.started',
      status: 'running',
      payload: backgroundToolPayload({
        toolId: 'claude-bgwait-1',
        toolName: 'Agent',
        label: 'Waiting on background task: pnpm dev',
        args: { backgroundWait: { tasks: [{ id: 'bash-strip-1', description: 'pnpm dev' }] } },
      }),
      createdAt: 3,
    }),
    event({ turnId: 'turn-1', seq: 4, kind: 'turn.completed', payload: { exitCode: 0 }, createdAt: 4 }),
  ], { isStreaming: false })

  const held = collectRunningBackgroundTasks(reducer.apply([], { isStreaming: false }).agentRuns)
  assert.equal(held.length, 1, 'only the real command counts; the wait row is excluded')

  // The command finishes turns later: the completion (an agent-initiated
  // follow-up turn) updates the ORIGINAL row via its toolId.
  const state = reducer.apply([
    event({ turnId: 'turn-2', seq: 1, kind: 'turn.started', createdAt: 10 }),
    event({
      turnId: 'turn-2',
      seq: 2,
      kind: 'tool.completed',
      status: 'completed',
      payload: backgroundToolPayload({ label: 'Finished in background: pnpm dev', result: { success: { text: 'done' } } }),
      createdAt: 11,
    }),
    event({ turnId: 'turn-2', seq: 3, kind: 'turn.completed', payload: { exitCode: 0 }, createdAt: 12 }),
  ], { isStreaming: false })

  assert.equal(collectRunningBackgroundTasks(state.agentRuns).length, 0, 'completed command leaves the strip')
})

test('a running background subagent is collected with the subagent mark', () => {
  const reducer = new SolAgentEventReducer()
  const state = reducer.apply([
    event({ turnId: 'turn-1', seq: 1, kind: 'turn.started', createdAt: 1 }),
    event({
      turnId: 'turn-1',
      seq: 2,
      kind: 'tool.started',
      status: 'running',
      payload: backgroundToolPayload({
        toolId: 'agent-strip-1',
        toolName: 'Agent',
        label: 'Running in background: audit the repo',
        args: { subagent_type: 'Explore', run_in_background: true },
        tool: { kind: 'agent', background: true },
        kind: 'agent',
      }),
      createdAt: 2,
    }),
    event({ turnId: 'turn-1', seq: 3, kind: 'turn.completed', payload: { exitCode: 0 }, createdAt: 3 }),
  ], { isStreaming: false })

  const tasks = collectRunningBackgroundTasks(state.agentRuns)
  assert.equal(tasks.length, 1)
  assert.equal(tasks[0].isSubagent, true)
})
