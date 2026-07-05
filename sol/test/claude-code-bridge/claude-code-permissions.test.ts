import test from 'node:test'
import assert from 'node:assert/strict'

import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { BrowserShellChatStartRequest } from '../../src/shared/chat/contracts.ts'
import type {
  RuntimeAgentCanonicalEventInput,
  RuntimeAgentTurnSink,
} from '../../src/main/lib/agent-runtime/extensions/types.ts'
import { resolvePermissionReply } from '../../src/main/lib/agent-runtime/permission-router.ts'
import {
  ClaudeCodeSessionManager,
  type ClaudeCodeSdkClientLike,
} from '../../src/main/lib/claude-code/session-manager.ts'

class FakeSdkClient implements ClaudeCodeSdkClientLike {
  sent: Array<{ text: string }> = []
  interrupts = 0
  closed = false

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

  async stopTask(): Promise<void> {}
  async setModel(): Promise<void> {}
  async setPermissionMode(): Promise<void> {}
  async applyFlagSettings(): Promise<void> {}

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
}

function recordingSink(): SinkRecorder {
  const recorder: SinkRecorder = {
    events: [],
    ends: [],
    sink: {
      emitEvent: () => {},
      emitCanonicalEvents: (events) => {
        recorder.events.push(...events)
      },
      authFallback: () => {},
      end: (payload) => {
        recorder.ends.push({ ok: payload.ok, reason: payload.reason })
      },
    },
  }
  return recorder
}

function startRequest(args: {
  conversationId: string
  permissionMode?: string
}): BrowserShellChatStartRequest {
  return {
    requestId: `req-${Math.random().toString(36).slice(2)}`,
    conversationId: args.conversationId,
    sessionId: `session-${args.conversationId}`,
    request: {
      messages: [{ role: 'user', parts: [{ type: 'text', text: 'hello' }] }],
    },
    context: {
      identity: {},
      runtime: {
        model: 'claude-code/opus-4-8',
        chatMode: 'agent',
        permissionMode: args.permissionMode ?? 'manual',
        intelligenceLevel: 'high',
        speed: 'standard',
      },
    },
  } as unknown as BrowserShellChatStartRequest
}

interface CanUseTool {
  (
    toolName: string,
    input: Record<string, unknown>,
    options: { toolUseID: string; agentID?: string; signal?: AbortSignal },
  ): Promise<{ behavior: string; message?: string; updatedInput?: Record<string, unknown> }>
}

function promptingHarness(): {
  manager: ClaudeCodeSessionManager
  clients: FakeSdkClient[]
  capturedOptions: Array<Record<string, unknown>>
} {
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
  })
  return { manager, clients, capturedOptions }
}

async function waitUntil(check: () => boolean, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!check()) {
    if (Date.now() > deadline) throw new Error('waitUntil timed out')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

function pendingPermission(recorder: SinkRecorder): { permissionId: string } | null {
  const event = recorder.events.find((entry) => entry.kind === 'permission.requested')
  if (!event) return null
  const permissionId = (event.payload as { permissionId?: unknown }).permissionId
  return typeof permissionId === 'string' ? { permissionId } : null
}

test('deny guidance from the approval card reaches the SDK deny message', async () => {
  const { manager, clients, capturedOptions } = promptingHarness()
  const human = recordingSink()
  const request = startRequest({ conversationId: 'conv-guidance' })
  const turn = manager.startTurn({
    requestId: request.requestId,
    chatId: request.sessionId,
    cwd: '/tmp',
    request,
    sink: human.sink,
  })
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)

  const canUseTool = (capturedOptions[0].sdkOptions as { canUseTool: CanUseTool }).canUseTool
  const pendingDecision = canUseTool('Bash', { command: 'npm install' }, { toolUseID: 'tool-guidance-1' })
  await waitUntil(() => pendingPermission(human) != null)
  const { permissionId } = pendingPermission(human)!

  resolvePermissionReply({
    requestId: request.requestId,
    permissionId,
    decision: 'deny',
    guidance: 'Use pnpm instead of npm',
  })
  const decision = await pendingDecision
  assert.equal(decision.behavior, 'deny')
  assert.match(String(decision.message), /denied this action and said: Use pnpm instead of npm/)

  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await turn
  await manager.closeAll()
})

test('deny without guidance keeps the plain denial message', async () => {
  const { manager, clients, capturedOptions } = promptingHarness()
  const human = recordingSink()
  const request = startRequest({ conversationId: 'conv-plain-deny' })
  const turn = manager.startTurn({
    requestId: request.requestId,
    chatId: request.sessionId,
    cwd: '/tmp',
    request,
    sink: human.sink,
  })
  await waitUntil(() => clients.length === 1 && clients[0].sent.length === 1)

  const canUseTool = (capturedOptions[0].sdkOptions as { canUseTool: CanUseTool }).canUseTool
  const pendingDecision = canUseTool('Bash', { command: 'rm -rf build' }, { toolUseID: 'tool-plain-1' })
  await waitUntil(() => pendingPermission(human) != null)
  const { permissionId } = pendingPermission(human)!

  resolvePermissionReply({
    requestId: request.requestId,
    permissionId,
    decision: 'deny',
  })
  const decision = await pendingDecision
  assert.equal(decision.behavior, 'deny')
  assert.equal(decision.message, 'The user denied this action.')

  clients[0].push({ type: 'result', subtype: 'success', is_error: false })
  await turn
  await manager.closeAll()
})
