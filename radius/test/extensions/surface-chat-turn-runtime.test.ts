import test, { mock } from 'node:test'
import assert from 'node:assert/strict'

import type { CanonicalRadiusAgentEvent } from '@inspector/chat-core'
import type {
  BrowserShellChatEndPayload,
  BrowserShellChatTurnActiveForConversationResponse,
  BrowserShellChatTurnHydrateResponse,
  BrowserShellChatTurnResumeResponse,
} from '../../src/shared/chat/contracts.ts'

import {
  SurfaceChatTurnRuntime,
  type RadiusCoreChatTurnApi,
} from '../../src/renderer/internal-pages/chat/surface-chat-turn-runtime.ts'
// Import the chat-core runtime value from its source module: tsx's ESM loader
// does not surface `export *`-re-exported values through the barrel (see
// surface-reducer-dedup.test.ts), so we go to the module directly.
import * as canonicalRadiusEventsModule from '../../../packages/chat-core/src/agent/canonical-radius-events.ts'

const canonicalRadiusEvents = (
  canonicalRadiusEventsModule as typeof canonicalRadiusEventsModule & {
    default?: typeof canonicalRadiusEventsModule
  }
).default ?? canonicalRadiusEventsModule
const { createCanonicalRadiusAgentEvent } = canonicalRadiusEvents

// The surface streaming runtime is where the nasty turn-lifecycle races land:
// attaching to a turn that started before mount, draining the last events before
// an end, and never resurrecting a stopped turn. Extracting it from React is
// precisely what lets us pin those races deterministically here, with a fake
// IPC api and no renderer.

function event(
  turnId: string,
  seq: number,
  kind: CanonicalRadiusAgentEvent['kind'],
  payload: Record<string, unknown> = {},
): CanonicalRadiusAgentEvent {
  return createCanonicalRadiusAgentEvent({
    conversationId: 'conversation-1',
    turnId,
    seq,
    kind,
    source: 'pi',
    runId: `run-${turnId}`,
    payload,
    createdAt: seq,
  })
}

const COMPLETED_END: BrowserShellChatEndPayload = { ok: true, reason: 'completed' }

/**
 * Let the runtime's async hydrate/resume settle. Each pass crosses a macrotask
 * boundary (setImmediate fires only once the microtask queue is empty), which
 * drains an entire chain of awaited resolved promises regardless of its depth —
 * so adding an `await` to the hydrate/backfill paths can't silently make
 * assertions race the runtime, the way a fixed microtask-tick count would.
 */
async function flush(): Promise<void> {
  for (let i = 0; i < 3; i += 1) await new Promise<void>((resolve) => setImmediate(resolve))
}

async function flushCoalescedCommit(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 20))
  await flush()
}

class FakeChatTurnApi implements RadiusCoreChatTurnApi {
  hydrateResponse: BrowserShellChatTurnHydrateResponse = { ok: true, turns: [] }
  activeResponse: BrowserShellChatTurnActiveForConversationResponse = { ok: true, turnId: null }
  readonly resumeByTurn = new Map<string, BrowserShellChatTurnResumeResponse>()
  readonly resumeCalls: Array<{ turnId: string; afterSeq: number }> = []

  private readonly eventListeners = new Map<string, (payload: unknown) => void>()
  private readonly endListeners = new Map<string, (payload: unknown) => void>()

  onTurnEvents(turnId: string, callback: (payload: unknown) => void): () => void {
    this.eventListeners.set(turnId, callback)
    return () => {
      if (this.eventListeners.get(turnId) === callback) this.eventListeners.delete(turnId)
    }
  }

  onTurnEnd(turnId: string, callback: (payload: unknown) => void): () => void {
    this.endListeners.set(turnId, callback)
    return () => {
      if (this.endListeners.get(turnId) === callback) this.endListeners.delete(turnId)
    }
  }

  async resumeTurn(request: { turnId: string; afterSeq: number }): Promise<unknown> {
    this.resumeCalls.push(request)
    return this.resumeByTurn.get(request.turnId) ?? { ok: true, events: [] }
  }

  async activeTurnForConversation(): Promise<unknown> {
    return this.activeResponse
  }

  async hydrateConversation(): Promise<unknown> {
    return this.hydrateResponse
  }

  emitEvents(turnId: string, events: CanonicalRadiusAgentEvent[]): void {
    this.eventListeners.get(turnId)?.({ turnId, events })
  }

  emitEnd(turnId: string, end: BrowserShellChatEndPayload): void {
    this.endListeners.get(turnId)?.(end)
  }

  isSubscribed(turnId: string): boolean {
    return this.eventListeners.has(turnId)
  }
}

test('discovers the live turn from the session, streams it, then ends cleanly', async () => {
  const api = new FakeChatTurnApi()
  api.activeResponse = { ok: true, turnId: 'turn-1' }
  const runtime = new SurfaceChatTurnRuntime(() => api)

  runtime.beginConversation('conversation-1')
  runtime.setVolatileInputs(null, 'session-1')
  await flush()

  // Session-scoped discovery attached us to the live turn even with no hint.
  assert.equal(runtime.getSnapshot().isStreaming, true)
  assert.ok(api.isSubscribed('turn-1'))

  api.emitEvents('turn-1', [
    event('turn-1', 1, 'turn.started'),
    event('turn-1', 2, 'message.delta', { itemId: 'assistant-1', text: 'Hello' }),
  ])
  await flushCoalescedCommit()
  assert.equal(runtime.getSnapshot().agentRuns.length, 1)

  api.emitEnd('turn-1', COMPLETED_END)
  await flush()

  const snapshot = runtime.getSnapshot()
  assert.equal(snapshot.isStreaming, false)
  assert.deepEqual(snapshot.end, COMPLETED_END)
  // Ending tears the live subscription (and its poll) down.
  assert.equal(api.isSubscribed('turn-1'), false)
})

test('publishes reduced plan progress and clears it when the surface changes conversations', async () => {
  const api = new FakeChatTurnApi()
  api.activeResponse = { ok: true, turnId: 'turn-plan' }
  const runtime = new SurfaceChatTurnRuntime(() => api)

  runtime.beginConversation('conversation-1')
  runtime.setVolatileInputs(null, 'session-1')
  await flush()
  api.emitEvents('turn-plan', [
    event('turn-plan', 1, 'turn.started'),
    event('turn-plan', 2, 'tool.completed', {
      toolId: 'create-1',
      toolName: 'TaskCreate',
      planMutation: {
        operation: 'upsert',
        id: '1',
        content: 'Verify the Claude flow',
        status: 'in_progress',
      },
    }),
  ])
  await flushCoalescedCommit()

  assert.deepEqual(runtime.getSnapshot().planProgress, [{
    turnId: 'turn-plan',
    key: 'plan:turn-plan',
    contributingToolIds: ['create-1'],
    steps: [{ id: '1', content: 'Verify the Claude flow', status: 'in_progress' }],
    totalCount: 1,
    completedCount: 0,
    currentStepIndex: 0,
    lastSeq: 2,
  }])

  runtime.beginConversation('conversation-2')
  assert.deepEqual(runtime.getSnapshot().planProgress, [])
  runtime.endConversation()
})

test('immediately backfills skipped live patch sequences before a later event can hide them', async () => {
  const api = new FakeChatTurnApi()
  api.activeResponse = { ok: true, turnId: 'turn-patch-gap' }
  const runtime = new SurfaceChatTurnRuntime(() => api)

  runtime.beginConversation('conversation-1')
  runtime.setVolatileInputs(null, 'session-1')
  await flush()

  api.emitEvents('turn-patch-gap', [
    event('turn-patch-gap', 1, 'turn.started'),
    event('turn-patch-gap', 2, 'message.completed', {
      itemId: 'assistant-before-edit',
      text: 'Applying the edit now.',
    }),
  ])
  await flushCoalescedCommit()

  const patchEvent = event('turn-patch-gap', 3, 'file.patch.updated', {
    toolId: 'edit-call-1',
    snapshotScope: 'item',
    snapshotPaths: ['index.html'],
    file: {
      path: 'index.html',
      kind: 'modify',
      linesAdded: 17,
      linesRemoved: 7,
      patch: '@@ -1 +1 @@\n-old\n+new',
    },
  })
  api.resumeByTurn.set('turn-patch-gap', {
    ok: true,
    events: [patchEvent],
  })
  const resumeCallsBeforeGap = api.resumeCalls.length

  // Simulate the transport dropping seq 3 but delivering seq 4. A max-seq
  // cursor would resume after 4 forever and the live edit row would only appear
  // when completion metadata arrived. The contiguous cursor must notice the gap
  // and immediately resume after seq 2.
  api.emitEvents('turn-patch-gap', [
    event('turn-patch-gap', 4, 'turn.heartbeat', { message: 'Still working.' }),
  ])
  await flushCoalescedCommit()

  const gapResumeCalls = api.resumeCalls.slice(resumeCallsBeforeGap)
  assert.ok(
    gapResumeCalls.some((call) => call.turnId === 'turn-patch-gap' && call.afterSeq === 2),
    'sequence gap triggered an immediate resume from the last contiguous event',
  )
  const serializedRuns = JSON.stringify(runtime.getSnapshot().agentRuns)
  assert.equal(serializedRuns.includes('index.html'), true)
  assert.equal(serializedRuns.includes('"linesAdded":17'), true)
  assert.equal(serializedRuns.includes('"linesRemoved":7'), true)
  runtime.endConversation()
})

test('does not resurrect a stopped turn when a stale hint points back to it', async () => {
  const api = new FakeChatTurnApi()
  api.activeResponse = { ok: true, turnId: 'turn-1' }
  const runtime = new SurfaceChatTurnRuntime(() => api)

  runtime.beginConversation('conversation-1')
  runtime.setVolatileInputs(null, 'session-1')
  await flush()
  api.emitEnd('turn-1', COMPLETED_END)
  await flush()
  assert.equal(runtime.getSnapshot().isStreaming, false)

  // After a stop the host nulls activeTurnId; later it can re-surface the same,
  // now-ended id as a hint. It must stay detached.
  runtime.setVolatileInputs('turn-1', 'session-1')
  assert.equal(runtime.getSnapshot().isStreaming, false)
  assert.equal(api.isSubscribed('turn-1'), false)
})

test('switching conversations does not re-attach the previous turn via a stale hint', async () => {
  const api = new FakeChatTurnApi()
  api.activeResponse = { ok: true, turnId: null } // no discovery — attach via the host hint
  const runtime = new SurfaceChatTurnRuntime(() => api)

  // Conversation A, attached to turn-a via the host-pushed hint.
  runtime.beginConversation('conversation-a')
  runtime.setVolatileInputs('turn-a', 'session-1')
  await flush()
  assert.ok(api.isSubscribed('turn-a'))
  const resumesForABeforeSwitch = api.resumeCalls.filter((call) => call.turnId === 'turn-a').length

  // Switch to conversation B, replaying the hook's effect order within one
  // commit: beginConversation (effect 1) then setVolatileInputs (effect 2).
  // beginConversation must not reconcile against conversation A's stale hint.
  runtime.beginConversation('conversation-b')
  runtime.setVolatileInputs('turn-b', 'session-1')
  await flush()

  // No extra resume fired for the old turn (no spurious attach); the new turn
  // is the one now attached.
  assert.equal(
    api.resumeCalls.filter((call) => call.turnId === 'turn-a').length,
    resumesForABeforeSwitch,
  )
  assert.equal(api.isSubscribed('turn-a'), false)
  assert.ok(api.isSubscribed('turn-b'))

  // turn-b is still attached — clear its live resume poll so the test runner's
  // event loop can drain and the process exits (other tests end/detach their
  // turn, which tears the poll down for them).
  runtime.endConversation()
})

test('drains journaled events via resume before honoring an end', async () => {
  const api = new FakeChatTurnApi()
  api.activeResponse = { ok: true, turnId: 'turn-9' }
  const runtime = new SurfaceChatTurnRuntime(() => api)

  runtime.beginConversation('conversation-1')
  runtime.setVolatileInputs(null, 'session-1')
  await flush()

  // Surface saw the start + partial message live but missed turn.completed (it
  // lands in the journal); resume must backfill it when the end arrives.
  api.emitEvents('turn-9', [
    event('turn-9', 1, 'turn.started'),
    event('turn-9', 2, 'message.delta', { itemId: 'assistant-1', text: 'partial' }),
  ])
  api.resumeByTurn.set('turn-9', {
    ok: true,
    events: [event('turn-9', 3, 'turn.completed', { exitCode: 0 })],
  })
  const resumeCallsBeforeEnd = api.resumeCalls.length

  api.emitEnd('turn-9', COMPLETED_END)
  await flush()

  // finalizeEnd issued at least one resume to drain before ending.
  assert.ok(api.resumeCalls.filter((call) => call.turnId === 'turn-9').length > resumeCallsBeforeEnd)
  assert.equal(runtime.getSnapshot().isStreaming, false)
  assert.equal(runtime.getSnapshot().agentRuns.length, 1)
})

test('prunes stale reduced runs when a resubmit replacement starts at an earlier turn index', async () => {
  const api = new FakeChatTurnApi()
  api.hydrateResponse = {
    ok: true,
    turns: [
      {
        turnId: 'turn-1',
        requestId: 'req-1',
        status: 'completed',
        model: 'pi',
        activeTurnIndex: 0,
        createdAt: 1,
        events: [
          event('turn-1', 1, 'turn.started'),
          event('turn-1', 2, 'message.completed', { itemId: 'assistant-1', text: 'kept answer' }),
          event('turn-1', 3, 'turn.completed', { exitCode: 0 }),
        ],
      },
      {
        turnId: 'turn-stale',
        requestId: 'req-stale',
        status: 'completed',
        model: 'pi',
        activeTurnIndex: 1,
        createdAt: 2,
        events: [
          event('turn-stale', 1, 'turn.started'),
          event('turn-stale', 2, 'message.completed', { itemId: 'assistant-stale', text: 'stale answer' }),
          event('turn-stale', 3, 'turn.completed', { exitCode: 0 }),
        ],
      },
    ],
  }
  api.activeResponse = { ok: true, turnId: null }
  const runtime = new SurfaceChatTurnRuntime(() => api)

  runtime.beginConversation('conversation-1')
  runtime.setVolatileInputs(null, 'session-1')
  await flush()

  assert.equal(JSON.stringify(runtime.getSnapshot().agentRuns).includes('stale answer'), true)

  runtime.setVolatileInputs('turn-replacement', 'session-1', 1)
  assert.equal(JSON.stringify(runtime.getSnapshot().agentRuns).includes('stale answer'), false)
  assert.ok(api.isSubscribed('turn-replacement'))

  api.emitEvents('turn-replacement', [
    event('turn-replacement', 1, 'turn.started'),
    event('turn-replacement', 2, 'message.completed', { itemId: 'assistant-replacement', text: 'replacement answer' }),
  ])
  await flushCoalescedCommit()

  const snapshot = runtime.getSnapshot()
  const serializedRuns = JSON.stringify(snapshot.agentRuns)
  assert.equal(serializedRuns.includes('kept answer'), true)
  assert.equal(serializedRuns.includes('replacement answer'), true)
  assert.equal(serializedRuns.includes('stale answer'), false)
  assert.deepEqual(snapshot.agentRuns.map((run) => run.turnIndex), [0, 1])

  runtime.endConversation()
})

test('prunes stale reduced runs from an index-only pending resubmit boundary', async () => {
  const api = new FakeChatTurnApi()
  api.hydrateResponse = {
    ok: true,
    turns: [
      {
        turnId: 'turn-1',
        requestId: 'req-1',
        status: 'completed',
        model: 'pi',
        activeTurnIndex: 0,
        createdAt: 1,
        events: [
          event('turn-1', 1, 'turn.started'),
          event('turn-1', 2, 'message.completed', { itemId: 'assistant-1', text: 'kept answer' }),
          event('turn-1', 3, 'turn.completed', { exitCode: 0 }),
        ],
      },
      {
        turnId: 'turn-stale',
        requestId: 'req-stale',
        status: 'completed',
        model: 'pi',
        activeTurnIndex: 1,
        createdAt: 2,
        events: [
          event('turn-stale', 1, 'turn.started'),
          event('turn-stale', 2, 'message.completed', { itemId: 'assistant-stale', text: 'stale answer' }),
          event('turn-stale', 3, 'turn.completed', { exitCode: 0 }),
        ],
      },
    ],
  }
  api.activeResponse = { ok: true, turnId: null }
  const runtime = new SurfaceChatTurnRuntime(() => api)

  runtime.beginConversation('conversation-1')
  runtime.setVolatileInputs(null, 'session-1')
  await flush()

  assert.equal(JSON.stringify(runtime.getSnapshot().agentRuns).includes('stale answer'), true)

  // On retry/resubmit, the session snapshot becomes streaming before main has
  // allocated the replacement turn id. The pending activeTurnIndex alone must
  // be enough to hide the superseded failed run, otherwise the UI flashes the
  // stale run as an active "Working" block before switching to "Thinking".
  runtime.setVolatileInputs(null, 'session-1', 1)
  assert.equal(JSON.stringify(runtime.getSnapshot().agentRuns).includes('stale answer'), false)
  assert.equal(runtime.getSnapshot().isStreaming, false)
  assert.equal(api.isSubscribed('pending-replacement:1'), false)

  runtime.setVolatileInputs('turn-replacement', 'session-1', 1)
  assert.ok(api.isSubscribed('turn-replacement'))

  api.emitEvents('turn-replacement', [
    event('turn-replacement', 1, 'turn.started'),
    event('turn-replacement', 2, 'message.completed', { itemId: 'assistant-replacement', text: 'replacement answer' }),
  ])
  await flushCoalescedCommit()

  const serializedRuns = JSON.stringify(runtime.getSnapshot().agentRuns)
  assert.equal(serializedRuns.includes('kept answer'), true)
  assert.equal(serializedRuns.includes('replacement answer'), true)
  assert.equal(serializedRuns.includes('stale answer'), false)

  runtime.endConversation()
})

test('honors a replacement boundary recorded before hydrate resolves', async () => {
  // Production effect order: the hook forwards setVolatileInputs synchronously
  // right after beginConversation, BEFORE the async hydrate resolves. Here the
  // hint's prune runs against an empty reducer, so hydrate must not resurrect a
  // superseded turn whose row main hasn't dropped yet.
  const api = new FakeChatTurnApi()
  api.hydrateResponse = {
    ok: true,
    turns: [
      {
        turnId: 'turn-1',
        requestId: 'req-1',
        status: 'completed',
        model: 'pi',
        activeTurnIndex: 0,
        createdAt: 1,
        events: [
          event('turn-1', 1, 'turn.started'),
          event('turn-1', 2, 'message.completed', { itemId: 'assistant-1', text: 'kept answer' }),
          event('turn-1', 3, 'turn.completed', { exitCode: 0 }),
        ],
      },
      {
        turnId: 'turn-stale',
        requestId: 'req-stale',
        status: 'completed',
        model: 'pi',
        activeTurnIndex: 1,
        createdAt: 2,
        events: [
          event('turn-stale', 1, 'turn.started'),
          event('turn-stale', 2, 'message.completed', { itemId: 'assistant-stale', text: 'stale answer' }),
          event('turn-stale', 3, 'turn.completed', { exitCode: 0 }),
        ],
      },
    ],
  }
  api.activeResponse = { ok: true, turnId: null }
  const runtime = new SurfaceChatTurnRuntime(() => api)

  runtime.beginConversation('conversation-1')
  // Hint arrives before hydrate has a chance to resolve.
  runtime.setVolatileInputs('turn-replacement', 'session-1', 1)
  await flush()

  const serializedRuns = JSON.stringify(runtime.getSnapshot().agentRuns)
  assert.equal(serializedRuns.includes('kept answer'), true)
  assert.equal(serializedRuns.includes('stale answer'), false)

  runtime.endConversation()
})

test('honors an index-only replacement boundary recorded before hydrate resolves', async () => {
  // Resubmit snapshots can expose the replacement turn index before main has
  // allocated or published a concrete replacement turn id. Hydrate must still
  // honor that pending boundary; otherwise a stale journaled failed run can
  // reappear after the empty-reducer prune has already run.
  const api = new FakeChatTurnApi()
  api.hydrateResponse = {
    ok: true,
    turns: [
      {
        turnId: 'turn-1',
        requestId: 'req-1',
        status: 'completed',
        model: 'pi',
        activeTurnIndex: 0,
        createdAt: 1,
        events: [
          event('turn-1', 1, 'turn.started'),
          event('turn-1', 2, 'message.completed', { itemId: 'assistant-1', text: 'kept answer' }),
          event('turn-1', 3, 'turn.completed', { exitCode: 0 }),
        ],
      },
      {
        turnId: 'turn-stale',
        requestId: 'req-stale',
        status: 'completed',
        model: 'pi',
        activeTurnIndex: 1,
        createdAt: 2,
        events: [
          event('turn-stale', 1, 'turn.started'),
          event('turn-stale', 2, 'message.completed', { itemId: 'assistant-stale', text: 'stale answer' }),
          event('turn-stale', 3, 'turn.completed', { exitCode: 0 }),
        ],
      },
    ],
  }
  api.activeResponse = { ok: true, turnId: null }
  const runtime = new SurfaceChatTurnRuntime(() => api)

  runtime.beginConversation('conversation-1')
  // Pending index arrives before hydrate resolves, but activeTurnId is still null.
  runtime.setVolatileInputs(null, 'session-1', 1)
  await flush()

  const serializedRuns = JSON.stringify(runtime.getSnapshot().agentRuns)
  assert.equal(serializedRuns.includes('kept answer'), true)
  assert.equal(serializedRuns.includes('stale answer'), false)
  assert.equal(api.isSubscribed('pending-replacement:1'), false)

  runtime.endConversation()
})

test('reset on conversation change disposes the old reduction', async () => {
  const api = new FakeChatTurnApi()
  api.activeResponse = { ok: true, turnId: 'turn-1' }
  const runtime = new SurfaceChatTurnRuntime(() => api)

  runtime.beginConversation('conversation-1')
  runtime.setVolatileInputs(null, 'session-1')
  await flush()
  api.emitEvents('turn-1', [
    event('turn-1', 1, 'turn.started'),
    event('turn-1', 2, 'message.delta', { itemId: 'assistant-1', text: 'Hi' }),
  ])
  await flushCoalescedCommit()
  assert.equal(runtime.getSnapshot().agentRuns.length, 1)

  // Switching conversations rebuilds a fresh reducer and detaches.
  api.activeResponse = { ok: true, turnId: null }
  runtime.beginConversation('conversation-2')
  await flush()

  const snapshot = runtime.getSnapshot()
  assert.equal(snapshot.agentRuns.length, 0)
  assert.equal(snapshot.end, null)
  assert.equal(snapshot.isStreaming, false)
  assert.equal(api.isSubscribed('turn-1'), false)
})

test('polls resume on an interval while a turn is attached', async () => {
  mock.timers.enable({ apis: ['setInterval'] })
  try {
    const api = new FakeChatTurnApi()
    api.activeResponse = { ok: true, turnId: 'turn-1' }
    const runtime = new SurfaceChatTurnRuntime(() => api)

    runtime.beginConversation('conversation-1')
    runtime.setVolatileInputs(null, 'session-1')
    await flush()
    const callsAfterAttach = api.resumeCalls.length

    mock.timers.tick(2_000)
    await flush()
    assert.ok(api.resumeCalls.length > callsAfterAttach, 'poll issued another resume')

    // Ending stops the poll: further ticks produce no new resume calls.
    api.emitEnd('turn-1', COMPLETED_END)
    await flush()
    const callsAfterEnd = api.resumeCalls.length
    mock.timers.tick(2_000)
    await flush()
    assert.equal(api.resumeCalls.length, callsAfterEnd)
  } finally {
    mock.timers.reset()
  }
})

test('falls back to the hydrated end when there is no live turn', async () => {
  const api = new FakeChatTurnApi()
  api.hydrateResponse = {
    ok: true,
    turns: [
      {
        turnId: 'turn-old',
        requestId: 'req-1',
        status: 'completed',
        model: 'pi',
        activeTurnIndex: 0,
        createdAt: 1,
        events: [
          event('turn-old', 1, 'turn.started'),
          event('turn-old', 2, 'message.delta', { itemId: 'assistant-1', text: 'done' }),
          event('turn-old', 3, 'turn.completed', { exitCode: 0 }),
        ],
        end: COMPLETED_END,
      },
    ],
  }
  api.activeResponse = { ok: true, turnId: null }
  const runtime = new SurfaceChatTurnRuntime(() => api)

  runtime.beginConversation('conversation-1')
  runtime.setVolatileInputs(null, 'session-1')
  await flush()

  const snapshot = runtime.getSnapshot()
  assert.equal(snapshot.isStreaming, false)
  assert.deepEqual(snapshot.end, COMPLETED_END)
  assert.equal(snapshot.agentRuns.length, 1)
})

test('projects agent-initiated parent turn metadata into hydrated runs', async () => {
  const api = new FakeChatTurnApi()
  api.hydrateResponse = {
    ok: true,
    turns: [
      {
        turnId: 'turn-agent',
        requestId: 'req-agent',
        status: 'completed',
        model: 'pi',
        activeTurnIndex: 2,
        createdAt: 1,
        events: [
          event('turn-agent', 1, 'turn.started', { origin: 'agent', parentTurnIndex: 0 }),
          event('turn-agent', 2, 'message.completed', {
            itemId: 'assistant-agent',
            text: 'Background task finished: demo',
          }),
          event('turn-agent', 3, 'turn.completed', { exitCode: 0 }),
        ],
        end: COMPLETED_END,
      },
    ],
  }
  api.activeResponse = { ok: true, turnId: null }
  const runtime = new SurfaceChatTurnRuntime(() => api)

  runtime.beginConversation('conversation-1')
  runtime.setVolatileInputs(null, 'session-1')
  await flush()

  const run = runtime.getSnapshot().agentRuns[0]
  assert.equal(run?.turnIndex, 2)
  assert.equal(run?.origin, 'agent')
  assert.equal(run?.parentTurnIndex, 0)
})

function hydratedTurnZero() {
  return {
    turnId: 'turn-0',
    requestId: 'req-0',
    status: 'completed' as const,
    model: 'pi',
    activeTurnIndex: 0,
    createdAt: 1,
    events: [
      event('turn-0', 1, 'turn.started'),
      event('turn-0', 2, 'message.completed', { itemId: 'assistant-0', text: 'earlier answer' }),
      event('turn-0', 3, 'turn.completed', { exitCode: 0 }),
    ],
  }
}

async function streamAndEndLiveTurn(api: FakeChatTurnApi, runtime: SurfaceChatTurnRuntime): Promise<void> {
  runtime.beginConversation('conversation-1')
  runtime.setVolatileInputs(null, 'session-1')
  await flush()

  // The host snapshot names the live turn with its id AND index together (the
  // radius turn store publishes them atomically while a turn is active).
  runtime.setVolatileInputs('turn-live', 'session-1', 1)
  assert.ok(api.isSubscribed('turn-live'))

  api.emitEvents('turn-live', [
    event('turn-live', 1, 'turn.started'),
    event('turn-live', 2, 'message.completed', { itemId: 'assistant-live', text: 'streamed answer' }),
    event('turn-live', 3, 'turn.completed', { exitCode: 0 }),
  ])
  await flushCoalescedCommit()
  assert.equal(JSON.stringify(runtime.getSnapshot().agentRuns).includes('streamed answer'), true)

  api.emitEnd('turn-live', COMPLETED_END)
  await flush()
}

test('keeps the finished turn when the host clears both hints at turn end', async () => {
  // The snapshot sequence the (gated) host emits across an ordinary turn's
  // lifetime: (turn-live, 1) while streaming, then (null, null) once the radius
  // turn store ends the turn — the store derives its index atomically from its
  // id, and resolvePendingReplacementIndex never fills the index back in for a
  // send. The finished turn must survive the hint clearing.
  const api = new FakeChatTurnApi()
  api.hydrateResponse = { ok: true, turns: [hydratedTurnZero()] }
  api.activeResponse = { ok: true, turnId: null }
  const runtime = new SurfaceChatTurnRuntime(() => api)

  await streamAndEndLiveTurn(api, runtime)

  runtime.setVolatileInputs(null, 'session-1', null)
  const serializedRuns = JSON.stringify(runtime.getSnapshot().agentRuns)
  assert.equal(serializedRuns.includes('earlier answer'), true)
  assert.equal(serializedRuns.includes('streamed answer'), true)

  runtime.endConversation()
})

test('an index-only hint surviving past turn end destroys the finished turn', async () => {
  // Pins WHY the host gates the pending index (resolvePendingReplacementIndex):
  // `endTurn` nulls the store's activeTurnId while the legacy streaming-session
  // lifecycle can still read 'streaming', and its activeTurnIndex names the turn
  // that just finished. Un-gated, the snapshot emitted in that window was
  // {activeTurnId: null, activeTurnIndex: K} — which this runtime interprets as
  // a pending resubmit boundary and destructively prunes the finished turn (the
  // "streamed message goes blank" bug). When turn replacement becomes an
  // event-carried fact and this prune path is deleted, this hint must become
  // inert and the pruned assertions below flip to survival.
  const api = new FakeChatTurnApi()
  api.hydrateResponse = { ok: true, turns: [hydratedTurnZero()] }
  api.activeResponse = { ok: true, turnId: null }
  const runtime = new SurfaceChatTurnRuntime(() => api)

  await streamAndEndLiveTurn(api, runtime)

  runtime.setVolatileInputs(null, 'session-1', 1)
  const serializedRuns = JSON.stringify(runtime.getSnapshot().agentRuns)
  assert.equal(serializedRuns.includes('earlier answer'), true)
  assert.equal(serializedRuns.includes('streamed answer'), false)

  runtime.endConversation()
})
