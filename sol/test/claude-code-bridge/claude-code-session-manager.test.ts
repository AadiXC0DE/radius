import test from 'node:test'
import assert from 'node:assert/strict'

import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { BrowserShellChatStartRequest } from '../../src/shared/chat/contracts.ts'
import type {
  RuntimeAgentCanonicalEventInput,
  RuntimeAgentTurnSink,
} from '../../src/main/lib/agent-runtime/extensions/types.ts'
import {
  ClaudeCodeSessionManager,
  type ClaudeCodeSdkClientLike,
  type ClaudeCodeSessionManagerHooks,
} from '../../src/main/lib/claude-code/session-manager.ts'

class FakeSdkClient implements ClaudeCodeSdkClientLike {
  sent: Array<{ text: string }> = []
  interrupts = 0
  closed = false
  modelChanges: string[] = []
  permissionModeChanges: string[] = []
  flagSettings: Array<Record<string, unknown>> = []

  private queue: SDKMessage[] = []
  private waiter: ((value: IteratorResult<SDKMessage>) => void) | null = null

  push(message: Record<string, unknown>): void {
    const sdkMessage = message as unknown as SDKMessage
    if (this.waiter) {
      const resolve = this.waiter
      this.waiter = null
      resolve({ value: sdkMessage, done: false })
      return
    }
    this.queue.push(sdkMessage)
  }

  start(): AsyncIterable<SDKMessage> {
    const self = this
    return {
      [Symbol.asyncIterator]() {
        return {
          next(): Promise<IteratorResult<SDKMessage>> {
            if (self.queue.length > 0) {
              return Promise.resolve({ value: self.queue.shift() as SDKMessage, done: false })
            }
            if (self.closed) return Promise.resolve({ value: undefined, done: true })
            return new Promise((resolve) => {
              self.waiter = resolve
            })
          },
        }
      },
    }
  }

  sendUserMessage(text: string): void {
    this.sent.push({ text })
  }

  async interrupt(): Promise<void> {
    this.interrupts += 1
  }

  async setModel(model: string): Promise<void> {
    this.modelChanges.push(model)
  }

  async setPermissionMode(mode: string): Promise<void> {
    this.permissionModeChanges.push(mode)
  }

  async applyFlagSettings(settings: Record<string, unknown>): Promise<void> {
    this.flagSettings.push(settings)
  }

  close(): void {
    this.closed = true
    if (this.waiter) {
      const resolve = this.waiter
      this.waiter = null
      resolve({ value: undefined as never, done: true })
    }
  }
}

interface SinkRecorder {
  sink: RuntimeAgentTurnSink
  events: RuntimeAgentCanonicalEventInput[]
  ends: Array<{ ok: boolean; reason?: string }>
  authFallbacks: string[]
}

function recordingSink(): SinkRecorder {
  const recorder: SinkRecorder = {
    events: [],
    ends: [],
    authFallbacks: [],
    sink: {
      emitEvent: () => {},
      emitCanonicalEvents: (events) => {
        recorder.events.push(...events)
      },
      authFallback: (message) => {
        recorder.authFallbacks.push(message)
      },
      end: (payload) => {
        recorder.ends.push({ ok: payload.ok, reason: payload.reason })
      },
    },
  }
  return recorder
}

function startRequest(args: {
  conversationId: string
  text?: string
  model?: string
  chatMode?: string
}): BrowserShellChatStartRequest {
  return {
    requestId: `req-${Math.random().toString(36).slice(2)}`,
    conversationId: args.conversationId,
    sessionId: `session-${args.conversationId}`,
    request: {
      messages: [{ role: 'user', parts: [{ type: 'text', text: args.text ?? 'hello' }] }],
    },
    context: {
      identity: {},
      runtime: {
        model: args.model ?? 'claude-code/opus-4-8',
        chatMode: args.chatMode ?? 'agent',
        permissionMode: 'auto-approve',
        intelligenceLevel: 'high',
        speed: 'standard',
      },
    },
  } as unknown as BrowserShellChatStartRequest
}

function managerWithFakes(overrides: Partial<ClaudeCodeSessionManagerHooks> = {}): {
  manager: ClaudeCodeSessionManager
  clients: FakeSdkClient[]
  sessionIds: Map<string, string>
} {
  const clients: FakeSdkClient[] = []
  const sessionIds = new Map<string, string>()
  const manager = new ClaudeCodeSessionManager({
    createClient: () => {
      const client = new FakeSdkClient()
      clients.push(client)
      return client
    },
    resolveNativeConfig: async () => ({ connected: true, mode: 'claude-config', env: {} }) as never,
    sessionStore: () => ({
      getClaudeSessionId: (conversationId: string) => sessionIds.get(conversationId) ?? null,
      setClaudeSessionId: (conversationId: string, claudeSessionId: string) => {
        sessionIds.set(conversationId, claudeSessionId)
      },
    }),
    ...overrides,
  })
  return { manager, clients, sessionIds }
}

async function waitUntil(check: () => boolean, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!check()) {
    if (Date.now() > deadline) throw new Error('waitUntil timed out')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

function turnOpts(request: BrowserShellChatStartRequest, sink: RuntimeAgentTurnSink) {
  return {
    requestId: request.requestId,
    chatId: request.sessionId,
    cwd: '/tmp',
    request,
    sink,
  }
}

test('turn ends on result but the session and client survive', async () => {
  const { manager, clients, sessionIds } = managerWithFakes()
  const recorder = recordingSink()
  const request = startRequest({ conversationId: 'conv-1' })

  const turn = manager.startTurn(turnOpts(request, recorder.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)
  assert.equal(clients[0].sent[0].text, 'hello')

  clients[0].push({ type: 'result', subtype: 'success', is_error: false, session_id: 'claude-session-1' })
  await turn

  assert.deepEqual(recorder.ends, [{ ok: true, reason: undefined }])
  assert.equal(clients[0].closed, false)
  assert.equal(sessionIds.get('conv-1'), 'claude-session-1')
  await manager.closeAll()
})

test('second turn reuses the live client and applies knob changes', async () => {
  const { manager, clients } = managerWithFakes()

  const first = recordingSink()
  const firstRequest = startRequest({ conversationId: 'conv-2' })
  const firstTurn = manager.startTurn(turnOpts(firstRequest, first.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)
  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await firstTurn

  const second = recordingSink()
  const secondRequest = startRequest({ conversationId: 'conv-2', text: 'again', model: 'claude-code/sonnet-5', chatMode: 'plan' })
  const secondTurn = manager.startTurn(turnOpts(secondRequest, second.sink))
  await waitUntil(() => clients[0].sent.length === 2)

  assert.equal(clients.length, 1)
  assert.deepEqual(clients[0].modelChanges, ['claude-sonnet-5'])
  assert.deepEqual(clients[0].permissionModeChanges, ['plan'])

  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await secondTurn
  await manager.closeAll()
})

test('a queued turn attaches after the running turn results', async () => {
  const { manager, clients } = managerWithFakes()

  const first = recordingSink()
  const second = recordingSink()
  const firstTurn = manager.startTurn(turnOpts(startRequest({ conversationId: 'conv-3', text: 'one' }), first.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)
  const secondTurn = manager.startTurn(turnOpts(startRequest({ conversationId: 'conv-3', text: 'two' }), second.sink))

  // The second turn queues: nothing sent until the first result lands.
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.equal(clients[0].sent.length, 1)

  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await firstTurn
  await waitUntil(() => clients[0].sent.length === 2)
  assert.equal(clients[0].sent[1].text, 'two')
  assert.equal(first.ends.length, 1)
  assert.equal(second.ends.length, 0)

  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await secondTurn
  assert.deepEqual(second.ends, [{ ok: true, reason: undefined }])
  await manager.closeAll()
})

function pushBackgroundLaunch(client: FakeSdkClient, conversationTag: string): void {
  client.push({
    type: 'assistant',
    message: { id: `msg-${conversationTag}`, content: [{ type: 'tool_use', id: `bash-${conversationTag}`, name: 'Bash', input: { command: 'sleep 90', run_in_background: true, description: 'sleep then report' } }] },
    parent_tool_use_id: null,
  })
  client.push({ type: 'system', subtype: 'task_started', task_id: `task-${conversationTag}`, tool_use_id: `bash-${conversationTag}`, description: 'sleep then report' })
}

test('turn holds open while background tasks run and completes when they drain', async () => {
  const { manager, clients } = managerWithFakes({
    startAgentTurn: () => {
      throw new Error('the held turn should receive the follow-up; no agent-initiated turn expected')
    },
  })

  const human = recordingSink()
  const turn = manager.startTurn(turnOpts(startRequest({ conversationId: 'conv-4' }), human.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)

  // Claude backgrounds a command mid-turn, answers, and the SDK turn ends —
  // but the Sol turn holds because the task is still running.
  pushBackgroundLaunch(clients[0], 'conv4')
  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await waitUntil(() => human.events.some((event) =>
    event.kind === 'system.notice' && String(event.payload.message).includes('Waiting for 1 background task')))
  assert.equal(human.ends.length, 0, 'turn stays open while the task runs')

  // The task finishes: notification + auto-continuation stream into the SAME turn.
  clients[0].push({ type: 'system', subtype: 'task_notification', task_id: 'task-conv4', tool_use_id: 'bash-conv4', status: 'completed', summary: 'done', output_file: '/tmp/t.log' })
  clients[0].push({
    type: 'assistant',
    message: { id: 'msg-follow', content: [{ type: 'text', text: 'The background command finished.' }] },
    parent_tool_use_id: null,
  })
  clients[0].push({ type: 'result', subtype: 'success', is_error: false, origin: { kind: 'task-notification' } })
  await turn

  assert.deepEqual(human.ends, [{ ok: true, reason: undefined }])
  assert.ok(human.events.some((event) => event.kind === 'tool.completed'), 'task completion renders in the held turn')
  assert.ok(human.events.some((event) => event.kind === 'message.completed'), 'follow-up text renders in the held turn')
  await manager.closeAll()
})

test('stop while holding detaches; a later completion opens an agent-initiated turn', async () => {
  const agentTurns: SinkRecorder[] = []
  const { manager, clients } = managerWithFakes({
    startAgentTurn: () => {
      const recorder = recordingSink()
      agentTurns.push(recorder)
      return {
        requestId: `agent-req-${agentTurns.length}`,
        runId: `agent-run-${agentTurns.length}`,
        sink: recorder.sink,
      }
    },
  })

  const human = recordingSink()
  const request = startRequest({ conversationId: 'conv-4b' })
  const turn = manager.startTurn(turnOpts(request, human.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)

  pushBackgroundLaunch(clients[0], 'conv4b')
  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await waitUntil(() => human.events.some((event) => event.kind === 'system.notice'))

  // The user dismisses the wait: the turn ends cleanly, the session (and its
  // background task) survive, and no hard-restart watchdog fires.
  manager.interruptTurn(request.requestId)
  await turn
  assert.deepEqual(human.ends, [{ ok: true, reason: undefined }])
  assert.equal(clients[0].closed, false)

  clients[0].push({ type: 'system', subtype: 'task_notification', task_id: 'task-conv4b', tool_use_id: 'bash-conv4b', status: 'completed', summary: 'done', output_file: '/tmp/t.log' })
  await waitUntil(() => agentTurns.length === 1)
  clients[0].push({
    type: 'assistant',
    message: { id: 'msg-follow-b', content: [{ type: 'text', text: 'The background command finished.' }] },
    parent_tool_use_id: null,
  })
  clients[0].push({ type: 'result', subtype: 'success', is_error: false, origin: { kind: 'task-notification' } })

  await waitUntil(() => agentTurns[0].ends.length === 1)
  assert.deepEqual(agentTurns[0].ends, [{ ok: true, reason: undefined }])
  assert.ok(agentTurns[0].events.some((event) => event.kind === 'message.completed'))
  await manager.closeAll()
})

test('idle sessions are reaped; sessions with running tasks are not', async () => {
  const { manager, clients } = managerWithFakes({ idleReapMs: 30 })

  // conv-5 holds on its running task; the user dismisses the wait so the turn
  // detaches while the task (and session) stay alive.
  const withTask = recordingSink()
  const taskRequest = startRequest({ conversationId: 'conv-5' })
  const taskTurn = manager.startTurn(turnOpts(taskRequest, withTask.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)
  clients[0].push({ type: 'system', subtype: 'task_started', task_id: 'task-5', description: 'watching' })
  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await waitUntil(() => withTask.events.some((event) => event.kind === 'system.notice'))
  manager.interruptTurn(taskRequest.requestId)
  await taskTurn

  const idle = recordingSink()
  const idleTurn = manager.startTurn(turnOpts(startRequest({ conversationId: 'conv-6' }), idle.sink))
  await waitUntil(() => clients.length === 2 && clients[1].sent.length === 1)
  clients[1].push({ type: 'result', subtype: 'success', is_error: false })
  await idleTurn

  await waitUntil(() => clients[1].closed)
  assert.equal(clients[0].closed, false, 'session with a running background task survives the reaper')
  await manager.closeAll()
  assert.equal(clients[0].closed, true)
})

test('cwd change restarts the session with a fresh client', async () => {
  const { manager, clients } = managerWithFakes()

  const first = recordingSink()
  const request = startRequest({ conversationId: 'conv-7' })
  const firstTurn = manager.startTurn(turnOpts(request, first.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)
  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await firstTurn

  const second = recordingSink()
  const secondRequest = startRequest({ conversationId: 'conv-7', text: 'other dir' })
  const secondTurn = manager.startTurn({ ...turnOpts(secondRequest, second.sink), cwd: '/tmp/elsewhere' })
  await waitUntil(() => clients.length === 2 && clients[1].sent.length === 1)
  assert.equal(clients[0].closed, true)

  clients[1].push({ type: 'result', subtype: 'success', is_error: false })
  await secondTurn
  await manager.closeAll()
})

test('abort interrupts without closing; the result ends the turn as aborted', async () => {
  const { manager, clients } = managerWithFakes()

  const recorder = recordingSink()
  const request = startRequest({ conversationId: 'conv-8' })
  const turn = manager.startTurn(turnOpts(request, recorder.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)

  manager.interruptTurn(request.requestId)
  await waitUntil(() => clients[0].interrupts === 1)
  assert.equal(clients[0].closed, false)

  clients[0].push({ type: 'result', subtype: 'success', is_error: true })
  await turn
  assert.deepEqual(recorder.ends, [{ ok: false, reason: 'aborted' }])
  assert.equal(clients[0].closed, false, 'session survives the user Stop')
  await manager.closeAll()
})
