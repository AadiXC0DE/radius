import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import type { BrowserShellChatStartRequest } from '../../src/shared/chat/contracts.ts'
import { CLAUDE_CODE_CONFIGURED_RUNTIME_MODEL_ID } from '../../src/shared/claude-code/claude-code-runtime.ts'
import type {
  RuntimeAgentCanonicalEventInput,
  RuntimeAgentTurnSink,
} from '../../src/main/lib/agent-runtime/extensions/types.ts'
import {
  buildClaudeCodeTurnInput,
  ClaudeCodeSessionManager,
  type ClaudeCodeSessionManagerHooks,
} from '../../src/main/lib/claude-code/session-manager.ts'
import { FakeSdkClient } from './fake-sdk-client.ts'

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
  permissionMode?: string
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
        permissionMode: args.permissionMode ?? 'auto-approve',
        intelligenceLevel: 'high',
        speed: 'standard',
      },
    },
  } as unknown as BrowserShellChatStartRequest
}

function managerWithFakes(overrides: Partial<ClaudeCodeSessionManagerHooks> = {}): {
  manager: ClaudeCodeSessionManager
  clients: FakeSdkClient[]
  clientOptions: Array<Record<string, unknown>>
  sessionIds: Map<string, string>
} {
  const clients: FakeSdkClient[] = []
  const clientOptions: Array<Record<string, unknown>> = []
  const sessionIds = new Map<string, string>()
  const manager = new ClaudeCodeSessionManager({
    createClient: (options) => {
      clientOptions.push(options as unknown as Record<string, unknown>)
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
  return { manager, clients, clientOptions, sessionIds }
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

test('turn input materializes pasted text attachments into readable reference paths', async () => {
  const pastedText = [
    'out/main/chunks/browser-shell.js',
    'The pasted payload should be readable by Claude Code.',
    'This line proves the inline data URL was decoded.',
  ].join('\n')
  const request = startRequest({ conversationId: 'conv-pasted-text', text: 'Please inspect the pasted text.' })
  ;(request.request as { attachments?: unknown }).attachments = [
    {
      id: `pasted-text-${Math.random().toString(36).slice(2)}`,
      source: 'paste',
      attachmentKind: 'text',
      originalName: 'pasted-text.txt',
      mimeType: 'text/plain',
      size: Buffer.byteLength(pastedText),
      createdAt: 123,
      dataUrl: `data:text/plain;base64,${Buffer.from(pastedText).toString('base64')}`,
    },
  ]

  let materializedDir: string | null = null
  try {
    const input = await buildClaudeCodeTurnInput(request)
    const referenced = /^- (.+) \(pasted-text\.txt\)$/m.exec(input.text)
    assert.ok(referenced?.[1], `expected a referenced pasted-text path in:\n${input.text}`)
    materializedDir = dirname(referenced[1])
    assert.equal(await readFile(referenced[1], 'utf8'), pastedText)
    assert.match(input.text, /\[Attached Files\]/)
    assert.match(input.text, /The pasted payload should be readable by Claude Code\./)
    assert.equal(input.images.length, 0)
  } finally {
    if (materializedDir) await rm(materializedDir, { recursive: true, force: true })
  }
})

test('turn input includes file mentions and the full selected skill instructions', async () => {
  const root = await mkdtemp(join(tmpdir(), 'radius-claude-selected-skill-'))
  const skillPath = join(root, 'SKILL.md')
  await writeFile(skillPath, [
    '---',
    'name: review',
    'description: Review code carefully.',
    '---',
    'Check the error path before approving.',
  ].join('\n'), 'utf8')

  try {
    const request = startRequest({ conversationId: 'conv-file-mentions', text: 'Inspect this.' })
    request.request.mentionContexts = [
      { kind: 'file', path: '/workspace/src/send.ts', label: 'send.ts' },
      { kind: 'browser-tab', path: 'browser-tab', label: 'Docs' },
      { kind: 'skill', path: skillPath, label: 'review' },
    ]

    const input = await buildClaudeCodeTurnInput(request)

    assert.match(input.text, /Referenced files:/)
    assert.match(input.text, /- \/workspace\/src\/send\.ts \(send\.ts\)/)
    assert.match(input.text, /\[Selected Skill Context\]/)
    assert.match(input.text, /## \/review/)
    assert.match(input.text, /Check the error path before approving\./)
    assert.match(input.text, new RegExp(skillPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    assert.doesNotMatch(input.text, /browser-tab/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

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

test('steering forwards image blocks and rejects a closed input stream', async () => {
  const { manager, clients } = managerWithFakes()
  const recorder = recordingSink()
  const request = startRequest({ conversationId: 'conv-steer-image' })
  const turn = manager.startTurn(turnOpts(request, recorder.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)

  manager.steerTurn(request.requestId, 'Inspect this image.', [{
    type: 'image',
    mimeType: 'image/png',
    data: 'aW1hZ2U=',
  }])
  assert.deepEqual(clients[0].sent[1], {
    text: 'Inspect this image.',
    images: [{ mimeType: 'image/png', data: 'aW1hZ2U=' }],
    priority: 'now',
  })

  clients[0].closed = true
  assert.throws(
    () => manager.steerTurn(request.requestId, 'This must not disappear.'),
    /input stream rejected/,
  )
  clients[0].closed = false
  // Claude emits a result for the interrupted query before it starts the
  // replacement answer. That boundary must not finish the visible Radius turn.
  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.deepEqual(recorder.ends, [])

  clients[0].push({
    type: 'assistant',
    message: { id: 'msg-steer-answer', content: [{ type: 'text', text: 'The image contains a screenshot.' }] },
    parent_tool_use_id: null,
  })
  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await turn
  assert.ok(recorder.events.some((event) =>
    event.kind === 'message.completed' && String(event.payload.text).includes('screenshot')))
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

test('switching into or out of a fallback-backed model restarts with the correct spawn options', async () => {
  const { manager, clients, clientOptions } = managerWithFakes()

  const first = recordingSink()
  const firstTurn = manager.startTurn(turnOpts(startRequest({ conversationId: 'conv-fallback-switch' }), first.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)
  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await firstTurn

  const fable = recordingSink()
  const fableTurn = manager.startTurn(turnOpts(startRequest({
    conversationId: 'conv-fallback-switch',
    text: 'use fable',
    model: 'claude-code/fable-5-1',
  }), fable.sink))
  await waitUntil(() => clients.length === 2 && clients[1].sent.length === 1)

  assert.equal(clients[0].closed, true)
  assert.deepEqual(clients[0].modelChanges, [])
  const fableOptions = clientOptions[1].sdkOptions as Record<string, unknown>
  assert.equal(fableOptions.model, 'claude-fable-5-1')
  assert.equal(fableOptions.fallbackModel, 'claude-opus-5')

  clients[1].push({ type: 'result', subtype: 'success', is_error: false })
  await fableTurn

  const sonnet = recordingSink()
  const sonnetTurn = manager.startTurn(turnOpts(startRequest({
    conversationId: 'conv-fallback-switch',
    text: 'use sonnet',
    model: 'claude-code/sonnet-5',
  }), sonnet.sink))
  await waitUntil(() => clients.length === 3 && clients[2].sent.length === 1)

  assert.equal(clients[1].closed, true)
  assert.deepEqual(clients[1].modelChanges, [])
  const sonnetOptions = clientOptions[2].sdkOptions as Record<string, unknown>
  assert.equal(sonnetOptions.model, 'claude-sonnet-5')
  assert.equal('fallbackModel' in sonnetOptions, false)

  clients[2].push({ type: 'result', subtype: 'success', is_error: false })
  await sonnetTurn
  await manager.closeAll()
})

test('switching between Fable models reuses the session when the fallback is unchanged', async () => {
  const { manager, clients } = managerWithFakes()

  const first = recordingSink()
  const firstTurn = manager.startTurn(turnOpts(startRequest({
    conversationId: 'conv-shared-fallback',
    model: 'claude-code/fable-5',
  }), first.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)
  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await firstTurn

  const second = recordingSink()
  const secondTurn = manager.startTurn(turnOpts(startRequest({
    conversationId: 'conv-shared-fallback',
    text: 'use fable 5.1',
    model: 'claude-code/fable-5-1',
  }), second.sink))
  await waitUntil(() => clients[0].sent.length === 2)

  assert.equal(clients.length, 1)
  assert.deepEqual(clients[0].modelChanges, ['claude-fable-5-1'])

  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await secondTurn
  await manager.closeAll()
})

test('switching to the Claude CLI model restarts without Radius model or tuning overrides', async () => {
  const { manager, clients, clientOptions } = managerWithFakes()

  const first = recordingSink()
  const firstTurn = manager.startTurn(turnOpts(startRequest({ conversationId: 'conv-native-model' }), first.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)
  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await firstTurn

  const second = recordingSink()
  const secondRequest = startRequest({
    conversationId: 'conv-native-model',
    text: 'use native settings',
    model: CLAUDE_CODE_CONFIGURED_RUNTIME_MODEL_ID,
  })
  const secondTurn = manager.startTurn(turnOpts(secondRequest, second.sink))
  await waitUntil(() => clients.length === 2 && clients[1].sent.length === 1)

  assert.equal(clients[0].closed, true)
  const sdkOptions = clientOptions[1].sdkOptions as Record<string, unknown>
  assert.equal('model' in sdkOptions, false)
  assert.equal('effort' in sdkOptions, false)
  assert.equal('thinking' in sdkOptions, false)
  assert.equal('settings' in sdkOptions, false)
  assert.equal('fallbackModel' in sdkOptions, false)

  clients[1].push({ type: 'result', subtype: 'success', is_error: false })
  await secondTurn
  await manager.closeAll()
})

test('a failed knob update restarts the session and attaches the turn to the replacement', async () => {
  const { manager, clients } = managerWithFakes()

  const first = recordingSink()
  const firstTurn = manager.startTurn(turnOpts(startRequest({ conversationId: 'conv-2b' }), first.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)
  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await firstTurn

  // The live setModel dies (wedged subprocess): the manager must restart and
  // attach the new turn to the REPLACEMENT session — attaching to the closed
  // original would hang the request forever (its pump is already done).
  clients[0].setModelError = new Error('subprocess gone')
  const second = recordingSink()
  const secondTurn = manager.startTurn(turnOpts(startRequest({ conversationId: 'conv-2b', text: 'again', model: 'claude-code/sonnet-5' }), second.sink))
  await waitUntil(() => clients.length === 2 && clients[1].sent.length === 1)
  assert.equal(clients[0].closed, true, 'the wedged session was stopped')
  assert.equal(clients[1].sent[0].text, 'again')

  clients[1].push({ type: 'result', subtype: 'success', is_error: false })
  await secondTurn
  assert.deepEqual(second.ends, [{ ok: true, reason: undefined }])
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

/** A plain background command (local_bash kind): never holds the Radius turn. */
function pushBackgroundLaunch(client: FakeSdkClient, conversationTag: string): void {
  client.push({
    type: 'assistant',
    message: { id: `msg-${conversationTag}`, content: [{ type: 'tool_use', id: `bash-${conversationTag}`, name: 'Bash', input: { command: 'sleep 90', run_in_background: true, description: 'sleep then report' } }] },
    parent_tool_use_id: null,
  })
  client.push({ type: 'system', subtype: 'task_started', task_id: `task-${conversationTag}`, tool_use_id: `bash-${conversationTag}`, description: 'sleep then report', task_type: 'local_bash' })
}

/** A background Task-tool subagent: the agent kind that holds the turn open. */
function pushSubagentLaunch(client: FakeSdkClient, conversationTag: string): void {
  client.push({
    type: 'assistant',
    message: { id: `msg-${conversationTag}`, content: [{ type: 'tool_use', id: `agent-${conversationTag}`, name: 'Task', input: { description: 'audit then report', prompt: 'audit the repo', subagent_type: 'Explore', run_in_background: true } }] },
    parent_tool_use_id: null,
  })
  client.push({ type: 'system', subtype: 'task_started', task_id: `task-${conversationTag}`, tool_use_id: `agent-${conversationTag}`, description: 'audit then report', subagent_type: 'Explore' })
}

test('ambient SDK housekeeping tasks stay out of the task tray and never mint follow-up turns', async () => {
  const agentTurns: SinkRecorder[] = []
  const { manager, clients } = managerWithFakes({
    startAgentTurn: () => {
      const recorder = recordingSink()
      agentTurns.push(recorder)
      return { requestId: 'agent-req-ambient', runId: 'agent-run-ambient', sink: recorder.sink }
    },
  })

  const human = recordingSink()
  const turn = manager.startTurn(turnOpts(startRequest({ conversationId: 'conv-ambient' }), human.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)

  clients[0].push({
    type: 'system',
    subtype: 'task_started',
    task_id: 'task-ambient',
    description: 'SDK housekeeping',
    task_type: 'remote_agent',
    ambient: true,
  })
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.deepEqual(manager.getBackgroundTasks('conv-ambient'), [])
  assert.equal(human.events.length, 0)

  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await turn
  assert.deepEqual(human.ends, [{ ok: true, reason: undefined }])

  // Retain launch-time ambient classification even if a terminal frame omits it.
  clients[0].push({
    type: 'system',
    subtype: 'task_notification',
    task_id: 'task-ambient',
    status: 'completed',
    summary: 'done',
  })
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.equal(agentTurns.length, 0)
  assert.deepEqual(manager.getBackgroundTasks('conv-ambient'), [])
  await manager.closeAll()
})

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
  // but the Radius turn holds because the task is still running.
  pushSubagentLaunch(clients[0], 'conv4')
  await waitUntil(() => human.events.some((event) =>
    event.kind === 'tool.started' && String(event.payload.label).includes('Running in background')))
  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.equal(human.ends.length, 0, 'turn stays open while the task runs')
  assert.ok(
    !human.events.some((event) =>
      event.kind === 'system.notice' && String(event.payload.message).includes('Waiting')),
    'the hold is represented by the live task row, not a transcript notice',
  )

  // The task finishes: notification + auto-continuation stream into the SAME turn.
  clients[0].push({ type: 'system', subtype: 'task_notification', task_id: 'task-conv4', tool_use_id: 'agent-conv4', status: 'completed', summary: 'done', output_file: '/tmp/t.log' })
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

test('stop while holding is total: tasks stop, rows cancel, and nothing follows up', async () => {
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

  pushSubagentLaunch(clients[0], 'conv4b')
  await waitUntil(() => human.events.some((event) =>
    event.kind === 'tool.started' && String(event.payload.label).includes('Running in background')))
  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await new Promise((resolve) => setTimeout(resolve, 25))

  // User stop: the task is a work item of this turn, so it stops with it.
  manager.interruptTurn(request.requestId)
  await turn
  assert.deepEqual(human.ends, [{ ok: false, reason: 'aborted' }])
  assert.deepEqual(clients[0].stoppedTasks, ['task-conv4b'])
  assert.ok(
    human.events.some((event) =>
      event.kind === 'tool.completed' &&
      event.status === 'cancelled' &&
      String(event.payload.label).includes('Stopped background task')),
    'the task row completes as cancelled on the still-attached sink',
  )
  assert.equal(clients[0].closed, false, 'the session survives the stop')

  // The SDK's own late stopped-notification is tombstoned: no duplicate row,
  // no agent-initiated turn.
  clients[0].push({ type: 'system', subtype: 'task_notification', task_id: 'task-conv4b', tool_use_id: 'agent-conv4b', status: 'stopped' })
  // Stray top-level traffic after a stop must not mint either (suppression).
  clients[0].push({
    type: 'assistant',
    message: { id: 'msg-stray', content: [{ type: 'text', text: 'leftover frame' }] },
    parent_tool_use_id: null,
  })
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.equal(agentTurns.length, 0, 'no follow-up turn after a user stop')

  // The next human turn re-opens the conversation normally.
  const second = recordingSink()
  const secondTurn = manager.startTurn(turnOpts(startRequest({ conversationId: 'conv-4b', text: 'again' }), second.sink))
  await waitUntil(() => clients[0].sent.length === 2)
  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await secondTurn
  assert.deepEqual(second.ends, [{ ok: true, reason: undefined }])
  await manager.closeAll()
})

test('displacement keeps tasks alive; the next turn holds and absorbs the completion', async () => {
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
  const turn = manager.startTurn(turnOpts(startRequest({ conversationId: 'conv-4c' }), human.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)
  pushSubagentLaunch(clients[0], 'conv4c')
  await waitUntil(() => human.events.some((event) =>
    event.kind === 'tool.started' && String(event.payload.label).includes('Running in background')))
  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await new Promise((resolve) => setTimeout(resolve, 25))

  // A new human message steals the slot: the held turn ends as a quiet
  // success (not "You stopped"), and the task keeps running.
  const second = recordingSink()
  const secondTurn = manager.startTurn(turnOpts(startRequest({ conversationId: 'conv-4c', text: 'two' }), second.sink))
  await turn
  assert.deepEqual(human.ends, [{ ok: true, reason: undefined }])
  await waitUntil(() => clients[0].sent.length === 2)
  assert.equal(clients[0].stoppedTasks.length, 0, 'displacement does not stop background tasks')

  // The second turn's result lands while the task still runs, so it holds
  // too — the conversation's live task is a work item of whichever turn is
  // attached, and the completion streams into it (no agent-initiated turn).
  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.equal(second.ends.length, 0, 'second turn holds on the inherited task')

  clients[0].push({ type: 'system', subtype: 'task_notification', task_id: 'task-conv4c', tool_use_id: 'agent-conv4c', status: 'completed', summary: 'done' })
  clients[0].push({
    type: 'assistant',
    message: { id: 'msg-follow-c', content: [{ type: 'text', text: 'The background command finished.' }] },
    parent_tool_use_id: null,
  })
  clients[0].push({ type: 'result', subtype: 'success', is_error: false, origin: { kind: 'task-notification' } })
  await secondTurn
  assert.deepEqual(second.ends, [{ ok: true, reason: undefined }])
  assert.ok(second.events.some((event) => event.kind === 'tool.completed'))
  assert.ok(second.events.some((event) => event.kind === 'message.completed'))
  assert.equal(agentTurns.length, 0, 'the held turn absorbed the follow-up')
  await manager.closeAll()
})

test('subagent progress frames never mint an agent-initiated turn', async () => {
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
  const turn = manager.startTurn(turnOpts(startRequest({ conversationId: 'conv-4d' }), human.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)
  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await turn

  // Subagent traffic (parent_tool_use_id set) with no attached turn: no mint.
  clients[0].push({
    type: 'assistant',
    message: { id: 'msg-sub', content: [{ type: 'tool_use', id: 'sub-tool-1', name: 'Read', input: {} }] },
    parent_tool_use_id: 'agent-parent-1',
  })
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.equal(agentTurns.length, 0)

  // Top-level assistant traffic still mints.
  clients[0].push({
    type: 'assistant',
    message: { id: 'msg-top', content: [{ type: 'text', text: 'follow-up' }] },
    parent_tool_use_id: null,
  })
  await waitUntil(() => agentTurns.length === 1)
  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await waitUntil(() => agentTurns[0].ends.length === 1)
  await manager.closeAll()
})

test('idle sessions are reaped; sessions with running tasks are not', async () => {
  const { manager, clients } = managerWithFakes({ idleReapMs: 30 })

  // conv-5's turn errors out while its task runs — the one path that leaves
  // a running task with no attached turn (a success result would hold, and a
  // user stop would kill the task). The reaper must skip this session.
  const withTask = recordingSink()
  const taskRequest = startRequest({ conversationId: 'conv-5' })
  const taskTurn = manager.startTurn(turnOpts(taskRequest, withTask.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)
  clients[0].push({ type: 'system', subtype: 'task_started', task_id: 'task-5', description: 'watching' })
  clients[0].push({ type: 'result', subtype: 'success', is_error: true })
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

  // The restart notice names the actual cause and renders as a status line
  // (not a work item — a tool-less turn must not grow a "Worked" block).
  const notice = second.events.find((event) => event.kind === 'system.notice')
  assert.ok(notice, 'restart emits a system notice')
  assert.equal(notice.payload?.message, 'Restarted the Claude Code session for a new working directory.')
  assert.equal(notice.payload?.display, 'status')

  clients[1].push({ type: 'result', subtype: 'success', is_error: false })
  await secondTurn
  await manager.closeAll()
})

test('Radius product skill plugin changes restart the session and reach the SDK', async () => {
  const { manager, clients, clientOptions } = managerWithFakes()

  const first = recordingSink()
  const request = startRequest({ conversationId: 'conv-skill-restart' })
  const firstTurn = manager.startTurn({
    ...turnOpts(request, first.sink),
    radiusProductSkillPluginPaths: ['/opt/radius/skills/radius-introduction'],
  })
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)
  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await firstTurn

  const second = recordingSink()
  const secondRequest = startRequest({ conversationId: 'conv-skill-restart', text: 'continue' })
  const secondTurn = manager.startTurn({
    ...turnOpts(secondRequest, second.sink),
    radiusProductSkillPluginPaths: [
      '/opt/radius/skills/radius-introduction',
      '/opt/radius/skills/radius-cli',
    ],
  })
  await waitUntil(() => clients.length === 2 && clients[1].sent.length === 1)
  assert.equal(clients[0].closed, true)
  const sdkOptions = clientOptions[1].sdkOptions as {
    plugins?: Array<{ type: string; path: string; skipMcpDiscovery?: boolean }>
    skills?: string
  }
  assert.deepEqual(sdkOptions.plugins, [
    {
      type: 'local',
      path: '/opt/radius/skills/radius-introduction',
      skipMcpDiscovery: true,
    },
    {
      type: 'local',
      path: '/opt/radius/skills/radius-cli',
      skipMcpDiscovery: true,
    },
  ])
  assert.equal(sdkOptions.skills, 'all')
  const notice = second.events.find((event) => event.kind === 'system.notice')
  assert.equal(notice?.payload?.message, 'Restarted the Claude Code session for updated skills.')

  clients[1].push({ type: 'result', subtype: 'success', is_error: false })
  await secondTurn
  await manager.closeAll()
})

test('enabling bypass restarts the session with the SDK dangerous-bypass capability', async () => {
  const { manager, clients, clientOptions } = managerWithFakes()

  const first = recordingSink()
  const firstRequest = startRequest({ conversationId: 'conv-permission-restart', permissionMode: 'ask' })
  const firstTurn = manager.startTurn(turnOpts(firstRequest, first.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)
  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await firstTurn

  const second = recordingSink()
  const secondRequest = startRequest({
    conversationId: 'conv-permission-restart',
    text: 'continue with bypass',
    permissionMode: 'bypass',
  })
  const secondTurn = manager.startTurn(turnOpts(secondRequest, second.sink))
  await waitUntil(() => clients.length === 2 && clients[1].sent.length === 1)
  assert.equal(clients[0].closed, true)
  const sdkOptions = clientOptions[1].sdkOptions as {
    permissionMode?: string
    allowDangerouslySkipPermissions?: boolean
  }
  assert.equal(sdkOptions.permissionMode, 'bypassPermissions')
  assert.equal(sdkOptions.allowDangerouslySkipPermissions, true)
  const notice = second.events.find((event) => event.kind === 'system.notice')
  assert.equal(notice?.payload?.message, 'Restarted the Claude Code session for updated permission settings.')

  clients[1].push({ type: 'result', subtype: 'success', is_error: false })
  await secondTurn
  await manager.closeAll()
})

test('an env-only restart with nothing running stays out of the transcript', async () => {
  let env: Record<string, string> = { CLAUDE_CONFIG_DIR: '/tmp/claude-home' }
  const { manager, clients } = managerWithFakes({
    resolveNativeConfig: async () => ({ connected: true, mode: 'claude-config', env }) as never,
  })

  const first = recordingSink()
  const request = startRequest({ conversationId: 'conv-env' })
  const firstTurn = manager.startTurn(turnOpts(request, first.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)
  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await firstTurn

  // The HIPAA compatibility action turns off Claude Code beta headers between
  // turns. The session must restart because env is spawn-time, while the
  // conversation resumes seamlessly and the user sees no restart notice.
  env = { ...env, CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: '1' }
  const second = recordingSink()
  const secondRequest = startRequest({ conversationId: 'conv-env', text: 'after env change' })
  const secondTurn = manager.startTurn(turnOpts(secondRequest, second.sink))
  await waitUntil(() => clients.length === 2 && clients[1].sent.length === 1)
  assert.equal(clients[0].closed, true)

  const notice = second.events.find((event) => event.kind === 'system.notice')
  assert.equal(notice, undefined, 'an imperceptible restart must not emit a transcript notice')

  clients[1].push({ type: 'result', subtype: 'success', is_error: false })
  await secondTurn
  await manager.closeAll()
})

test('an env-only restart that kills a running background task names the casualty', async () => {
  let env: Record<string, string> = { CLAUDE_CONFIG_DIR: '/tmp/claude-home' }
  const { manager, clients } = managerWithFakes({
    resolveNativeConfig: async () => ({ connected: true, mode: 'claude-config', env }) as never,
  })

  // An errored turn leaves its started task running with no attached turn
  // (same setup as the reaper test) — the restart will kill that task.
  const first = recordingSink()
  const request = startRequest({ conversationId: 'conv-env-task' })
  const firstTurn = manager.startTurn(turnOpts(request, first.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)
  clients[0].push({ type: 'system', subtype: 'task_started', task_id: 'task-env', description: 'dev server' })
  clients[0].push({ type: 'result', subtype: 'success', is_error: true })
  await firstTurn

  env = { ...env, ANTHROPIC_API_KEY: 'sk-late-arrival' }
  const second = recordingSink()
  const secondRequest = startRequest({ conversationId: 'conv-env-task', text: 'after env change' })
  const secondTurn = manager.startTurn(turnOpts(secondRequest, second.sink))
  await waitUntil(() => clients.length === 2 && clients[1].sent.length === 1)
  assert.equal(clients[0].closed, true)

  const notice = second.events.find((event) => event.kind === 'system.notice')
  assert.ok(notice, 'a restart that stops a background task emits a system notice')
  assert.equal(
    notice.payload?.message,
    'Restarted the Claude Code session to apply updated environment settings (stopped background task: dev server).',
  )
  assert.equal(notice.payload?.display, 'status')

  clients[1].push({ type: 'result', subtype: 'success', is_error: false })
  await secondTurn
  await manager.closeAll()
})

test('env churn outside the Claude allowlist does not restart the session', async () => {
  let env: Record<string, string> = { CLAUDE_CONFIG_DIR: '/tmp/claude-home', PATH: '/usr/bin' }
  const { manager, clients } = managerWithFakes({
    resolveNativeConfig: async () => ({ connected: true, mode: 'claude-config', env }) as never,
  })

  const first = recordingSink()
  const request = startRequest({ conversationId: 'conv-env-churn' })
  const firstTurn = manager.startTurn(turnOpts(request, first.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)
  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await firstTurn

  // Unrelated process.env churn inside Radius must not recycle a healthy session.
  env = { ...env, PATH: '/usr/bin:/opt/homebrew/bin', SOME_FEATURE_FLAG: '1' }
  const second = recordingSink()
  const secondRequest = startRequest({ conversationId: 'conv-env-churn', text: 'after unrelated churn' })
  const secondTurn = manager.startTurn(turnOpts(secondRequest, second.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 2)
  assert.equal(clients[0].closed, false, 'the session survives unrelated env churn')
  assert.equal(second.events.find((event) => event.kind === 'system.notice'), undefined)

  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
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

test('a terminal task_updated does not release the hold; only task_notification settles', async () => {
  const agentTurns: SinkRecorder[] = []
  const { manager, clients } = managerWithFakes({
    startAgentTurn: () => {
      const recorder = recordingSink()
      agentTurns.push(recorder)
      return { requestId: 'agent-req-x', runId: 'agent-run-x', sink: recorder.sink }
    },
  })

  const human = recordingSink()
  const turn = manager.startTurn(turnOpts(startRequest({ conversationId: 'conv-4e' }), human.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)
  pushSubagentLaunch(clients[0], 'conv4e')
  await waitUntil(() => human.events.some((event) =>
    event.kind === 'tool.started' && String(event.payload.label).includes('Running in background')))
  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await new Promise((resolve) => setTimeout(resolve, 25))

  // The SDK emits a terminal task_updated up to ~1s BEFORE the
  // task_notification; a follow-up result landing in that window must not
  // release the hold (observed live: updated T+0ms, result T+896ms,
  // notification T+898ms — the turn ended and orphaned the follow-up).
  clients[0].push({ type: 'system', subtype: 'task_updated', task_id: 'task-conv4e', patch: { status: 'completed', end_time: 1 } })
  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.equal(human.ends.length, 0, 'turn stays held between task_updated and task_notification')

  clients[0].push({ type: 'system', subtype: 'task_notification', task_id: 'task-conv4e', tool_use_id: 'agent-conv4e', status: 'completed', summary: 'done' })
  clients[0].push({
    type: 'assistant',
    message: { id: 'msg-follow-e', content: [{ type: 'text', text: 'The background command finished.' }] },
    parent_tool_use_id: null,
  })
  clients[0].push({ type: 'result', subtype: 'success', is_error: false, origin: { kind: 'task-notification' } })
  await turn
  assert.deepEqual(human.ends, [{ ok: true, reason: undefined }])
  assert.ok(human.events.some((event) => event.kind === 'message.completed'), 'follow-up streamed into the held turn')
  assert.equal(agentTurns.length, 0, 'no orphaned agent-initiated turn')
  await manager.closeAll()
})

test('a leaked hold releases after the grace window when no follow-up ever arrives', async () => {
  const agentTurns: SinkRecorder[] = []
  const { manager, clients } = managerWithFakes({
    holdReleaseGraceMs: 50,
    startAgentTurn: () => {
      const recorder = recordingSink()
      agentTurns.push(recorder)
      return { requestId: 'agent-req-leak', runId: 'agent-run-leak', sink: recorder.sink }
    },
  })

  const human = recordingSink()
  const turn = manager.startTurn(turnOpts(startRequest({ conversationId: 'conv-leak' }), human.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)
  pushSubagentLaunch(clients[0], 'convleak')
  await waitUntil(() => human.events.some((event) =>
    event.kind === 'tool.started' && String(event.payload.label).includes('Running in background')))
  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.equal(human.ends.length, 0, 'turn holds while the task runs')

  // Resumable async subagents can settle with a notification and then go
  // idle without the SDK's usual follow-up + result. The grace backstop must
  // finish the held turn instead of leaving the composer stuck on stop.
  clients[0].push({ type: 'system', subtype: 'task_notification', task_id: 'task-convleak', tool_use_id: 'agent-convleak', status: 'completed', summary: 'done' })
  await turn
  assert.deepEqual(human.ends, [{ ok: true, reason: undefined }])
  assert.equal(agentTurns.length, 0, 'no orphaned agent-initiated turn')
  await manager.closeAll()
})

test('a background command never holds the turn: notification-only completion mints a tool-style follow-up', async () => {
  const agentTurns: SinkRecorder[] = []
  const { manager, clients } = managerWithFakes({
    startAgentTurn: () => {
      const recorder = recordingSink()
      agentTurns.push(recorder)
      return { requestId: 'agent-req-cmd', runId: 'agent-run-cmd', sink: recorder.sink }
    },
  })

  const human = recordingSink()
  const turn = manager.startTurn(turnOpts(startRequest({ conversationId: 'conv-cmd' }), human.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)
  pushBackgroundLaunch(clients[0], 'convcap')
  await waitUntil(() => human.events.some((event) =>
    event.kind === 'tool.started' && String(event.payload?.label).includes('Running in background')))

  // A plain background command (local_bash) can be a daemon that never exits
  // — a dev server, a `while true` watcher — so "still running" must not keep
  // the Working ticker alive: the result ends the Radius turn deterministically.
  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await turn
  assert.deepEqual(human.ends, [{ ok: true, reason: undefined }])

  // If the command does finish later, its notification arrives with no
  // attached turn and re-enters the conversation as an agent-initiated turn.
  // Claude currently marks the terminal frame skip_transcript even though
  // the launch was visible. Launch-time visibility must still mint the
  // follow-up turn.
  clients[0].push({ type: 'system', subtype: 'task_notification', task_id: 'task-convcap', tool_use_id: 'bash-convcap', status: 'completed', summary: 'done', skip_transcript: true })
  await waitUntil(() => agentTurns.length === 1)
  assert.ok(agentTurns[0].events.some((event) =>
    event.kind === 'tool.completed'
    && String(event.payload?.label).includes('Finished in background: sleep then report')),
  'the reactivated turn gets a canonical tool completion row')
  assert.equal(
    agentTurns[0].events.some((event) =>
      event.kind === 'message.completed'
      && String(event.payload?.text).includes('Background task finished:')),
    false,
    'the tool completion is not duplicated as synthetic assistant prose',
  )
  await waitUntil(() => agentTurns[0].ends.length === 1)
  assert.deepEqual(agentTurns[0].ends, [{ ok: true, reason: undefined }])
  await manager.closeAll()
})

test('a background command with a Claude follow-up renders one tool completion plus provider text', async () => {
  const agentTurns: SinkRecorder[] = []
  const { manager, clients } = managerWithFakes({
    startAgentTurn: () => {
      const recorder = recordingSink()
      agentTurns.push(recorder)
      return { requestId: 'agent-req-cmd-follow', runId: 'agent-run-cmd-follow', sink: recorder.sink }
    },
  })

  const human = recordingSink()
  const turn = manager.startTurn(turnOpts(startRequest({ conversationId: 'conv-cmd-follow' }), human.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)
  pushBackgroundLaunch(clients[0], 'convcapfollow')
  await waitUntil(() => human.events.some((event) =>
    event.kind === 'tool.started' && String(event.payload?.label).includes('Running in background')))

  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await turn

  clients[0].push({
    type: 'system',
    subtype: 'task_notification',
    task_id: 'task-convcapfollow',
    tool_use_id: 'bash-convcapfollow',
    status: 'completed',
    summary: 'done',
  })
  await waitUntil(() => agentTurns.length === 1)
  clients[0].push({
    type: 'assistant',
    message: { id: 'msg-follow-command', content: [{ type: 'text', text: 'LIVE60_REACTIVATED: LIVE60_DONE' }] },
    parent_tool_use_id: null,
  })
  clients[0].push({ type: 'result', subtype: 'success', is_error: false, origin: { kind: 'task-notification' } })
  await waitUntil(() => agentTurns[0].ends.length === 1)

  assert.ok(agentTurns[0].events.some((event) =>
    event.kind === 'tool.completed'
    && String(event.payload?.label).includes('Finished in background: sleep then report')))
  const assistantMessages = agentTurns[0].events.filter((event) => event.kind === 'message.completed')
  assert.equal(assistantMessages.length, 1, 'only Claude\'s real follow-up renders as assistant prose')
  assert.equal(assistantMessages[0]?.payload?.text, 'LIVE60_REACTIVATED: LIVE60_DONE')
  await manager.closeAll()
})

test('live background task snapshots outlive the chat turn and clear on SDK terminal state', async () => {
  const { manager, clients } = managerWithFakes()
  const snapshots: Array<ReturnType<typeof manager.getBackgroundTasks>> = []
  const unsubscribe = manager.subscribeBackgroundTasks((snapshot) => {
    if (snapshot.conversationId === 'conv-registry') snapshots.push(snapshot.tasks)
  })

  const human = recordingSink()
  const turn = manager.startTurn(turnOpts(startRequest({ conversationId: 'conv-registry' }), human.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)
  pushBackgroundLaunch(clients[0], 'convregistry')
  await waitUntil(() => manager.getBackgroundTasks('conv-registry').length === 1)

  const [running] = manager.getBackgroundTasks('conv-registry')
  assert.equal(running.provider, 'claude-code')
  assert.equal(running.taskId, 'task-convregistry')
  assert.equal(running.description, 'sleep then report')
  assert.equal(running.kind, 'local_bash')
  assert.equal(running.isSubagent, false)
  assert.ok(running.startedAt > 0)

  clients[0].push({
    type: 'system',
    subtype: 'task_progress',
    task_id: 'task-convregistry',
    tool_use_id: 'bash-convregistry',
    description: 'sleep then report',
    summary: 'Waiting for the process',
  })
  await waitUntil(() => manager.getBackgroundTasks('conv-registry')[0]?.lastActivity === 'Waiting for the process')

  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await turn
  assert.equal(manager.getBackgroundTasks('conv-registry').length, 1, 'ending the chat turn does not end the SDK task')

  clients[0].push({
    type: 'system',
    subtype: 'task_notification',
    task_id: 'task-convregistry',
    tool_use_id: 'bash-convregistry',
    status: 'completed',
    summary: 'done',
    skip_transcript: true,
  })
  await waitUntil(() => manager.getBackgroundTasks('conv-registry').length === 0)
  assert.ok(snapshots.some((tasks) => tasks.length === 1), 'subscribers receive the live task')
  assert.deepEqual(snapshots.at(-1), [], 'subscribers receive terminal removal')

  unsubscribe()
  await manager.closeAll()
})

test('task tray stop: stopTask settles via the SDK notification and reports the terminal status', async () => {
  const { manager, clients } = managerWithFakes({ stopSettleTimeoutMs: 2_000 })

  const human = recordingSink()
  const turn = manager.startTurn(turnOpts(startRequest({ conversationId: 'conv-stop' }), human.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)
  pushBackgroundLaunch(clients[0], 'convstop')
  await waitUntil(() => human.events.some((event) =>
    event.kind === 'tool.started' && String(event.payload?.label).includes('Running in background')))
  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await turn

  const stopPromise = manager.stopBackgroundTask('conv-stop', 'task-convstop')
  await waitUntil(() => clients[0].stoppedTasks.includes('task-convstop'))
  clients[0].push({ type: 'system', subtype: 'task_notification', task_id: 'task-convstop', tool_use_id: 'bash-convstop', status: 'stopped' })
  assert.equal(await stopPromise, 'stopped')
  await manager.closeAll()
})

test('task tray stop edge cases: unreachable session/task, already-terminal race, unconfirmed timeout', async () => {
  const { manager, clients } = managerWithFakes({ stopSettleTimeoutMs: 120 })

  assert.equal(await manager.stopBackgroundTask('conv-nowhere', 'task-x'), 'unreachable', 'no session for the conversation')

  const human = recordingSink()
  const turn = manager.startTurn(turnOpts(startRequest({ conversationId: 'conv-stop2' }), human.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)
  pushBackgroundLaunch(clients[0], 'convstop2')
  pushBackgroundLaunch(clients[0], 'convstop2b')
  await waitUntil(() => human.events.filter((event) =>
    event.kind === 'tool.started' && String(event.payload?.label).includes('Running in background')).length >= 2)
  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await turn

  assert.equal(await manager.stopBackgroundTask('conv-stop2', 'task-untracked'), 'unreachable', 'session does not track the task')

  // Race: the task finishes on its own before the user's stop lands — the
  // write-once registry reports what actually happened, never 'stopped'.
  // (skip_transcript keeps the sessionless notification from minting a turn.)
  clients[0].push({ type: 'system', subtype: 'task_notification', task_id: 'task-convstop2', tool_use_id: 'bash-convstop2', status: 'completed', summary: 'done', skip_transcript: true })
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.equal(await manager.stopBackgroundTask('conv-stop2', 'task-convstop2'), 'completed')

  // Unconfirmed: a task whose stop never produces a terminal notification
  // must settle as timeout, not pretend the task died.
  assert.equal(await manager.stopBackgroundTask('conv-stop2', 'task-convstop2b'), 'timeout')
  assert.ok(clients[0].stoppedTasks.includes('task-convstop2b'), 'the stop was still sent to the SDK')
  await manager.closeAll()
})

test('a stray system frame between the notification and a missing follow-up does not defuse the grace backstop', async () => {
  const agentTurns: SinkRecorder[] = []
  const { manager, clients } = managerWithFakes({
    holdReleaseGraceMs: 80,
    startAgentTurn: () => {
      const recorder = recordingSink()
      agentTurns.push(recorder)
      return { requestId: 'agent-req-stray', runId: 'agent-run-stray', sink: recorder.sink }
    },
  })

  const human = recordingSink()
  const turn = manager.startTurn(turnOpts(startRequest({ conversationId: 'conv-stray' }), human.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)
  pushSubagentLaunch(clients[0], 'convstray')
  await waitUntil(() => human.events.some((event) =>
    event.kind === 'tool.started' && String(event.payload?.label).includes('Running in background')))
  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.equal(human.ends.length, 0, 'turn holds while the task runs')

  clients[0].push({ type: 'system', subtype: 'task_notification', task_id: 'task-convstray', tool_use_id: 'agent-convstray', status: 'completed', summary: 'done' })
  await new Promise((resolve) => setTimeout(resolve, 10))
  // Only follow-up traffic (assistant/stream/user/result) hands the release
  // back to the result path; a bookkeeping frame must leave the backstop
  // armed, or the hold leaks forever when the follow-up never arrives.
  clients[0].push({ type: 'system', subtype: 'status', status: 'compacting' })
  await turn
  assert.deepEqual(human.ends, [{ ok: true, reason: undefined }])
  assert.equal(agentTurns.length, 0, 'no orphaned agent-initiated turn')
  await manager.closeAll()
})

test('subagent permission prompts surface with attribution and fail closed on timeout', async () => {
  const clients: FakeSdkClient[] = []
  const capturedOptions: Array<Record<string, unknown>> = []
  const manager = new ClaudeCodeSessionManager({
    createClient: (clientOptions) => {
      capturedOptions.push(clientOptions as unknown as Record<string, unknown>)
      const client = new FakeSdkClient()
      clients.push(client)
      return client
    },
    resolveNativeConfig: async () => ({ connected: true, mode: 'claude-config', env: {} }) as never,
    sessionStore: () => ({
      getClaudeSessionId: () => null,
      setClaudeSessionId: () => {},
    }),
    subagentPermissionTimeoutMs: 50,
  })

  const human = recordingSink()
  const request = startRequest({ conversationId: 'conv-perm', permissionMode: 'manual' })
  const turn = manager.startTurn(turnOpts(request, human.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)
  // Register the asking task so the card is attributed to it.
  clients[0].push({ type: 'system', subtype: 'task_started', task_id: 'agent-sub-123', tool_use_id: 'agent-launch-1', description: 'survey repo', task_type: 'local_agent' })
  await waitUntil(() => human.events.some((event) => event.kind === 'tool.started'))

  const sdkOptions = capturedOptions[0].sdkOptions as {
    canUseTool: (
      toolName: string,
      input: Record<string, unknown>,
      options: { toolUseID: string; agentID?: string },
    ) => Promise<{ behavior: string; message?: string }>
  }
  // The prompt surfaces like a main-agent permission card (attributed), and —
  // because a pending permission parks the CLI's whole session — it must fail
  // closed on the deadline instead of awaiting an unanswered card forever.
  const decision = await sdkOptions.canUseTool('Bash', { command: 'ls -la /' }, {
    toolUseID: 'sub-tool-1',
    agentID: 'agent-sub-123',
  })
  assert.equal(decision.behavior, 'deny')
  assert.match(String(decision.message), /did not answer/)
  const prompt = human.events.find((event) => {
    const request = (event.payload as { request?: { summary?: unknown } }).request
    return typeof request?.summary === 'string' && request.summary.includes('Background agent')
  })
  assert.ok(prompt, 'permission prompt event carries subagent attribution')
  const promptSummary = String((prompt?.payload as { request?: { summary?: unknown } }).request?.summary)
  assert.ok(promptSummary.includes('survey repo'))
  const resolution = human.events.find((event) =>
    event.kind === 'tool.completed' && String(event.payload.label).startsWith('Denied (no answer)'))
  assert.ok(resolution, 'the pending card is closed out explicitly')
  assert.equal(resolution?.payload.toolId, 'sub-tool-1')

  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await new Promise((resolve) => setTimeout(resolve, 25))
  manager.interruptTurn(request.requestId)
  await turn
  await manager.closeAll()
})

test('the hold appends a trailing wait row and settlement completes it before the follow-up', async () => {
  const { manager, clients } = managerWithFakes({
    startAgentTurn: () => {
      throw new Error('the held turn should receive the follow-up; no agent-initiated turn expected')
    },
  })

  const human = recordingSink()
  const turn = manager.startTurn(turnOpts(startRequest({ conversationId: 'conv-wait' }), human.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)
  pushSubagentLaunch(clients[0], 'convwait')
  await waitUntil(() => human.events.some((event) =>
    event.kind === 'tool.started' && String(event.payload.label).includes('Running in background')))

  // SDK turn ends with the task still running: the hold begins and the wait
  // row is the trailing explanation for the still-playing send button.
  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await waitUntil(() => human.events.some((event) =>
    String(event.payload.toolId ?? '').startsWith('claude-bgwait-')))
  const waitRow = human.events.find((event) =>
    String(event.payload.toolId ?? '').startsWith('claude-bgwait-'))
  assert.equal(waitRow?.kind, 'tool.started')
  assert.equal(waitRow?.payload.label, 'Waiting on background task: audit then report')
  assert.equal((waitRow?.payload.tool as { background?: boolean }).background, true)
  assert.equal(human.ends.length, 0)

  // Settlement completes the wait row (no dangling spinner), then the
  // follow-up streams and the turn ends.
  clients[0].push({ type: 'system', subtype: 'task_notification', task_id: 'task-convwait', tool_use_id: 'agent-convwait', status: 'completed', summary: 'done', output_file: '/tmp/t.log' })
  clients[0].push({
    type: 'assistant',
    message: { id: 'msg-follow-wait', content: [{ type: 'text', text: 'The background command finished.' }] },
    parent_tool_use_id: null,
  })
  clients[0].push({ type: 'result', subtype: 'success', is_error: false, origin: { kind: 'task-notification' } })
  await turn

  assert.deepEqual(human.ends, [{ ok: true, reason: undefined }])
  const waitCompleted = human.events.find((event) =>
    event.kind === 'tool.completed' && String(event.payload.toolId ?? '').startsWith('claude-bgwait-'))
  assert.ok(waitCompleted, 'the wait row completes when the task settles')
  assert.equal(waitCompleted?.payload.label, 'Finished in background: audit then report')
  await manager.closeAll()
})

test('displacement closes the held turn wait row as continuing in background', async () => {
  const { manager, clients } = managerWithFakes({
    startAgentTurn: () => null,
  })

  const human = recordingSink()
  const turn = manager.startTurn(turnOpts(startRequest({ conversationId: 'conv-wait2' }), human.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)
  pushSubagentLaunch(clients[0], 'convwait2')
  await waitUntil(() => human.events.some((event) =>
    event.kind === 'tool.started' && String(event.payload.label).includes('Running in background')))
  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await waitUntil(() => human.events.some((event) =>
    String(event.payload.toolId ?? '').startsWith('claude-bgwait-')))

  // A new human message steals the slot; the held turn must close its wait
  // row before ending so no running spinner is left in a finished transcript.
  const second = recordingSink()
  const secondTurn = manager.startTurn(turnOpts(startRequest({ conversationId: 'conv-wait2', text: 'two' }), second.sink))
  await turn
  const closed = human.events.find((event) =>
    event.kind === 'tool.completed' && String(event.payload.toolId ?? '').startsWith('claude-bgwait-'))
  assert.ok(closed, 'displaced held turn completes its wait row')
  assert.equal(closed?.payload.label, 'Continuing in background')
  assert.deepEqual(human.ends, [{ ok: true, reason: undefined }])

  await waitUntil(() => clients[0].sent.length === 2)
  clients[0].push({ type: 'system', subtype: 'task_notification', task_id: 'task-convwait2', tool_use_id: 'agent-convwait2', status: 'completed', summary: 'done' })
  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await secondTurn
  await manager.closeAll()
})

test('user stop while holding cancels the wait row with the task rows', async () => {
  const { manager, clients } = managerWithFakes({ startAgentTurn: () => null })
  const human = recordingSink()
  const request = startRequest({ conversationId: 'conv-wait3' })
  const turn = manager.startTurn(turnOpts(request, human.sink))
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)
  pushSubagentLaunch(clients[0], 'convwait3')
  await waitUntil(() => human.events.some((event) =>
    event.kind === 'tool.started' && String(event.payload.label).includes('Running in background')))
  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await waitUntil(() => human.events.some((event) =>
    String(event.payload.toolId ?? '').startsWith('claude-bgwait-')))

  manager.interruptTurn(request.requestId)
  await turn
  const waitCancelled = human.events.find((event) =>
    event.kind === 'tool.completed' &&
    String(event.payload.toolId ?? '').startsWith('claude-bgwait-'))
  assert.ok(waitCancelled)
  assert.equal(waitCancelled?.status, 'cancelled')
  assert.equal(waitCancelled?.payload.label, 'Stopped background tasks')
  await manager.closeAll()
})
