import assert from 'node:assert/strict'
import test from 'node:test'

import type { CanonicalRadiusAgentEvent, RadiusAgentEventKind } from '@inspector/chat-core'
import type { ClientConfig, RunInput } from '@contextcompany/custom'

import {
  ChatTurnTccTelemetryRecorder,
  type ChatTurnTccTelemetryStart,
} from '../../src/main/lib/observability/tcc/chat-turn-recorder.ts'

const TURN_ID = 'turn-11111111-2222-4333-8444-555555555555'
const RUN_UUID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'

const baseStart: ChatTurnTccTelemetryStart = {
  turnId: TURN_ID,
  chatSessionId: 'chat-session-1',
  conversationId: 'conversation-1',
  runId: `claude-run-${RUN_UUID}`,
  provider: 'claude-code',
  modelId: 'claude-opus-4-8',
  harnessLabel: 'Claude Code',
  chatMode: 'agent',
  origin: 'user',
  userText: 'Fix the flaky test in ci.yml',
  startedAt: Date.parse('2026-07-05T12:00:00.000Z'),
}

const prodEnv = {
  TCC_API_KEY: 'tcc_prod_test-key',
  TCC_BASE_URL: 'https://tcc.example',
}

function turnEvent(input: {
  seq: number
  kind: RadiusAgentEventKind
  payload?: Record<string, unknown>
  status?: CanonicalRadiusAgentEvent['status']
  parentId?: string
  createdAt?: number
}): CanonicalRadiusAgentEvent {
  return {
    protocol: 'radius.agent.event' as const,
    version: 1 as const,
    eventId: `${TURN_ID}:${input.seq}`,
    conversationId: 'conversation-1',
    turnId: TURN_ID,
    seq: input.seq,
    ...(input.parentId ? { parentId: input.parentId } : {}),
    createdAt: input.createdAt ?? baseStart.startedAt + input.seq * 1_000,
    kind: input.kind,
    ...(input.status ? { status: input.status } : {}),
    source: 'claude-code',
    runId: baseStart.runId,
    payload: input.payload ?? {},
  }
}

function createRecorder(options: {
  env?: Record<string, string | undefined>
  preference?: boolean
  user?: { userId?: string; userName?: string; userEmail?: string }
}) {
  const sent: RunInput[] = []
  const configured: ClientConfig[] = []
  const recorder = new ChatTurnTccTelemetryRecorder({
    env: options.env ?? prodEnv,
    sdk: async () => ({
      configure: (config: ClientConfig) => {
        configured.push(config)
      },
      sendRun: async (input: RunInput) => {
        sent.push(input)
      },
    }),
    readShareChatTelemetry: async () => options.preference ?? true,
    resolveUser: async () => options.user,
  })
  return { recorder, sent, configured }
}

test('records an extension chat turn and sends one TCC run at turn end', async () => {
  const { recorder, sent, configured } = createRecorder({
    user: { userId: 'user-1', userName: 'Ada Lovelace', userEmail: 'ada@tryinspector.com' },
  })
  recorder.beginTurn(baseStart)
  recorder.recordEvents(TURN_ID, [
    turnEvent({ seq: 1, kind: 'turn.started' }),
    turnEvent({ seq: 2, kind: 'message.delta', payload: { itemId: 'segment-1', text: 'Working on ' } }),
    turnEvent({ seq: 3, kind: 'message.delta', payload: { itemId: 'segment-1', text: 'it…' } }),
    turnEvent({ seq: 4, kind: 'tool.started', payload: { toolId: 'tool-1', toolName: 'Bash' } }),
    turnEvent({
      seq: 5,
      kind: 'tool.completed',
      status: 'completed',
      payload: { toolId: 'tool-1', toolName: 'Bash', args: { command: 'pnpm test' }, result: 'tests passed' },
    }),
    // The completed segment text is authoritative and replaces its deltas.
    turnEvent({ seq: 6, kind: 'message.completed', payload: { itemId: 'segment-1', text: 'Fixed the flaky test.' } }),
    turnEvent({ seq: 7, kind: 'message.delta', payload: { itemId: 'segment-2', text: 'Anything else?' } }),
  ])
  await recorder.finishTurn(TURN_ID, {
    status: 'completed',
    completedAt: baseStart.startedAt + 10_000,
  })

  assert.equal(configured.length, 1)
  assert.equal(configured[0].apiKey, 'tcc_prod_test-key')
  assert.equal(configured[0].url, 'https://tcc.example/v1/custom')

  assert.equal(sent.length, 1)
  const run = sent[0]
  assert.equal(run.runId, RUN_UUID)
  assert.equal(run.sessionId, 'chat-session-1')
  assert.equal(run.conversational, true)
  assert.equal(run.prompt.user_prompt, 'Fix the flaky test in ci.yml')
  assert.equal(run.response, 'Fixed the flaky test.\n\nAnything else?')
  assert.equal(run.statusCode, 0)

  assert.equal(run.steps?.length, 1)
  assert.deepEqual(run.steps?.[0].model, { requested: 'claude-opus-4-8', used: 'claude-opus-4-8' })

  assert.equal(run.toolCalls?.length, 1)
  assert.equal(run.toolCalls?.[0].name, 'Bash')
  assert.equal(run.toolCalls?.[0].toolCallId, 'tool-1')
  assert.equal(run.toolCalls?.[0].args, JSON.stringify({ command: 'pnpm test' }))
  assert.equal(run.toolCalls?.[0].result, 'tests passed')
  assert.equal(run.toolCalls?.[0].statusCode, 0)

  const metadata = run.metadata ?? {}
  assert.equal(metadata['tcc.agent'], 'radius-browser-chat-claude-code')
  assert.equal(metadata.product, 'radius')
  assert.equal(metadata.agent, 'claude-code')
  assert.equal(metadata.feature, 'chat')
  assert.equal(metadata.origin, 'user')
  assert.equal(metadata.harness, 'Claude Code')
  assert.equal(metadata.environment, 'production')
  assert.equal(metadata.turnStatus, 'completed')
  assert.equal(metadata.provider, 'claude-code')
  assert.equal(metadata.modelId, 'claude-opus-4-8')
  assert.equal(metadata.runtimeModel, 'claude-code/claude-opus-4-8')
  assert.equal(metadata.chatMode, 'agent')
  assert.equal(metadata.userId, 'user-1')
  assert.equal(metadata.userEmail, 'ada@tryinspector.com')
})

test('failed turns report an error status with the turn.error message', async () => {
  const { recorder, sent } = createRecorder({})
  recorder.beginTurn(baseStart)
  recorder.recordEvents(TURN_ID, [
    turnEvent({ seq: 1, kind: 'turn.error', status: 'failed', payload: { message: 'provider exploded' } }),
  ])
  await recorder.finishTurn(TURN_ID, {
    status: 'failed',
    completedAt: baseStart.startedAt + 1_000,
  })

  assert.equal(sent.length, 1)
  assert.equal(sent[0].statusCode, 2)
  assert.equal(sent[0].statusMessage, 'provider exploded')
  assert.equal(sent[0].metadata?.turnStatus, 'failed')
})

test('cancelled turns send with a cancelled status message', async () => {
  const { recorder, sent } = createRecorder({})
  recorder.beginTurn(baseStart)
  await recorder.finishTurn(TURN_ID, {
    status: 'cancelled',
    completedAt: baseStart.startedAt + 1_000,
  })

  assert.equal(sent.length, 1)
  assert.equal(sent[0].statusCode, 0)
  assert.equal(sent[0].statusMessage, 'cancelled')
})

test('reports the harness-reported model as used when it differs from the request', async () => {
  const { recorder, sent } = createRecorder({})
  recorder.beginTurn(baseStart)
  await recorder.finishTurn(TURN_ID, {
    status: 'completed',
    completedAt: baseStart.startedAt + 1_000,
    usedModelId: 'claude-opus-4-8-20260115',
  })

  assert.equal(sent.length, 1)
  assert.deepEqual(sent[0].steps?.[0].model, {
    requested: 'claude-opus-4-8',
    used: 'claude-opus-4-8-20260115',
  })
})

test('does not send when the share-chat-telemetry preference is off', async () => {
  const { recorder, sent } = createRecorder({ preference: false })
  recorder.beginTurn(baseStart)
  recorder.recordEvents(TURN_ID, [
    turnEvent({ seq: 1, kind: 'message.completed', payload: { itemId: 'segment-1', text: 'hello' } }),
  ])
  await recorder.finishTurn(TURN_ID, {
    status: 'completed',
    completedAt: baseStart.startedAt + 1_000,
  })
  assert.equal(sent.length, 0)
})

test('does not send without a TCC API key even when the preference is on', async () => {
  const { recorder, sent } = createRecorder({ env: {}, preference: true })
  recorder.beginTurn(baseStart)
  await recorder.finishTurn(TURN_ID, {
    status: 'completed',
    completedAt: baseStart.startedAt + 1_000,
  })
  assert.equal(sent.length, 0)
})

test('abandoned turns are dropped without sending', async () => {
  const { recorder, sent } = createRecorder({})
  recorder.beginTurn(baseStart)
  recorder.abandonTurn(TURN_ID)
  await recorder.finishTurn(TURN_ID, {
    status: 'completed',
    completedAt: baseStart.startedAt + 1_000,
  })
  assert.equal(sent.length, 0)
})

test('a finished turn cannot be flushed twice', async () => {
  const { recorder, sent } = createRecorder({})
  recorder.beginTurn(baseStart)
  await recorder.finishTurn(TURN_ID, { status: 'completed', completedAt: baseStart.startedAt + 1_000 })
  await recorder.finishTurn(TURN_ID, { status: 'completed', completedAt: baseStart.startedAt + 2_000 })
  assert.equal(sent.length, 1)
})

test('caps recorded tool calls and marks the run truncated', async () => {
  const { recorder, sent } = createRecorder({})
  recorder.beginTurn(baseStart)
  for (let index = 0; index < 210; index += 1) {
    recorder.recordEvents(TURN_ID, [
      turnEvent({
        seq: index + 1,
        kind: 'tool.completed',
        status: 'completed',
        payload: { toolId: `tool-${index}`, toolName: 'Bash', result: 'ok' },
      }),
    ])
  }
  await recorder.finishTurn(TURN_ID, {
    status: 'completed',
    completedAt: baseStart.startedAt + 1_000,
  })

  assert.equal(sent.length, 1)
  assert.equal(sent[0].toolCalls?.length, 200)
  assert.equal(sent[0].metadata?.truncated, 'true')
})
