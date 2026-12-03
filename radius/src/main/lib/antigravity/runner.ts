import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { Readable, Writable } from 'node:stream'
import {
  ClientSideConnection,
  PROTOCOL_VERSION,
  RequestError,
  ndJsonStream,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
} from '@agentclientprotocol/sdk'
import type { AgentPermissionDecisionId } from '@inspector/chat-core'

import { acpRequestError } from '@main/lib/agent-runtime/acp-login.ts'
import type { RuntimeAgentTurnStartInput } from '@main/lib/agent-runtime/extensions/types.ts'
import { redactHarnessLogText } from '@main/lib/agent-runtime/harness-debug-log.ts'
import { defaultAgentChatDbPath, ensureAgentChatSchema, openAgentChatDatabase, type AgentChatDatabase } from '@main/lib/chat/chat-sqlite.ts'
import type { BrowserShellPermissionReplyPayload } from '@shared/chat/contracts'
import { startAntigravityBrowserMcp } from './browser-mcp.ts'
import { antigravityPrompt } from './input.ts'
import { AntigravityTranscript } from './transcript.ts'

type PermissionReply = (decision?: AgentPermissionDecisionId) => void

interface ActiveRun {
  abort(): void
  permissions: Map<string, PermissionReply>
}

const activeRuns = new Map<string, ActiveRun>()
const sessionDatabases = new Map<string, AgentChatDatabase>()

function getSessionDatabase(): AgentChatDatabase {
  const dbPath = defaultAgentChatDbPath()
  const existing = sessionDatabases.get(dbPath)
  if (existing) return existing
  const db = openAgentChatDatabase({ dbPath })
  ensureAgentChatSchema(db)
  sessionDatabases.set(dbPath, db)
  return db
}

function decisionId(kind: RequestPermissionRequest['options'][number]['kind']): AgentPermissionDecisionId {
  if (kind === 'reject_once' || kind === 'reject_always') return 'deny'
  return kind
}

export function replyToAntigravityPermission(input: BrowserShellPermissionReplyPayload): boolean {
  const reply = activeRuns.get(input.requestId)?.permissions.get(input.permissionId)
  if (!reply) return false
  reply(input.decision)
  return true
}

export function abortAntigravityTurn(requestId: string): void {
  activeRuns.get(requestId)?.abort()
}

type AntigravityTurnOptions = {
  spawnAcp: (cwd: string, environment?: NodeJS.ProcessEnv) => Promise<ChildProcessWithoutNullStreams> | ChildProcessWithoutNullStreams
  onAuthRequired?: () => Promise<void>
}

export async function runAntigravityTurn(input: RuntimeAgentTurnStartInput, options: AntigravityTurnOptions): Promise<void> {
  const { requestId, request, cwd, sink } = input
  const runId = input.runId ?? requestId
  const transcript = new AntigravityTranscript(input, runId)
  const permissions = new Map<string, PermissionReply>()
  let sessionId: string | undefined
  let streaming = false
  let aborted = false
  let cancellationTimer: NodeJS.Timeout | undefined
  let proc: ChildProcessWithoutNullStreams | undefined
  let browserMcp: Awaited<ReturnType<typeof startAntigravityBrowserMcp>> | undefined
  let connection: ClientSideConnection | undefined

  activeRuns.set(requestId, {
    permissions,
    abort() {
      if (aborted) return
      aborted = true
      if (streaming && sessionId && connection) {
        void connection.cancel({ sessionId }).catch(() => proc?.kill())
        cancellationTimer = setTimeout(() => proc?.kill('SIGKILL'), 5000)
      } else {
        proc?.kill()
      }
      for (const reply of permissions.values()) reply()
    },
  })

  try {
    const db = getSessionDatabase()
    const existing = db.prepare(`
      SELECT session_id, last_message_id FROM antigravity_sessions WHERE conversation_id = ? AND cwd = ?
    `).get(request.conversationId, cwd) as { session_id: string; last_message_id: string | null } | undefined
    const userMessageId = (request.request.historyMessages ?? request.request.messages)
      .findLast((message) => message.role === 'user')?.id ?? null
    const replacingLast = Boolean(request.request.restartPolicy === 'replace-active' || request.request.replacesMessageId
      || (userMessageId && existing?.last_message_id === userMessageId))
    const previousSession = replacingLast ? undefined : existing?.session_id
    const prompt = await antigravityPrompt(request, !previousSession)
    if (prompt.length === 0) throw new Error('Enter a message or attach a file to send to Antigravity.')
    if (aborted) throw new Error('Antigravity turn cancelled.')
    const spawned = options.spawnAcp(cwd, input.environment)
    const child = spawned instanceof Promise ? await spawned : spawned
    proc = child
    child.stderr.resume()
    const terminated = new Promise<never>((_, reject) => {
      child.once('error', reject)
      child.once('close', (code, signal) => {
        reject(new Error(`Antigravity exited (${code ?? signal ?? 'unknown'}).`))
      })
    })
    if (aborted) {
      child.kill()
      await terminated
    }
    const call = <T>(response: Promise<T>): Promise<T> => Promise.race([response, terminated])
    const acp = new ClientSideConnection(() => ({
      async sessionUpdate(update) {
        // session/load replays the agent’s history. Radius already journals its own history.
        if (streaming && update.sessionId === sessionId) transcript.update(update.update)
      },
      async requestPermission(params): Promise<RequestPermissionResponse> {
        if (!streaming || aborted || params.sessionId !== sessionId) {
          return { outcome: { outcome: 'cancelled' } }
        }
        const permissionId = randomUUID()
        // Use the one-time rejection if the agent offers both rejection scopes.
        const options = new Map<AgentPermissionDecisionId, RequestPermissionRequest['options'][number]>()
        for (const option of params.options) {
          const id = decisionId(option.kind)
          if (!options.has(id) || option.kind === 'reject_once') options.set(id, option)
        }
        return new Promise((resolve) => {
          permissions.set(permissionId, (decision) => {
            permissions.delete(permissionId)
            const option = decision && options.get(decision)
            transcript.resolvePermission(params.toolCall, permissionId, option ? decision : undefined)
            resolve({ outcome: option
              ? { outcome: 'selected', optionId: option.optionId }
              : { outcome: 'cancelled' } })
          })
          transcript.requestPermission(params.toolCall, permissionId, [...options].map(([id, option]) => ({
            id, label: option.name,
          })))
        })
      },
    }), ndJsonStream(
      Writable.toWeb(child.stdin) as WritableStream<Uint8Array>,
      Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>,
    ))
    void acp.closed.catch(() => {})
    connection = acp
    const initialized = await call(acp.initialize({
      protocolVersion: PROTOCOL_VERSION,
      clientInfo: { name: 'radius', title: 'Radius', version: '1' },
      clientCapabilities: {},
    }))
    if (initialized.protocolVersion !== PROTOCOL_VERSION) throw new Error('Unsupported Antigravity protocol version.')

    browserMcp = await startAntigravityBrowserMcp(input)
    if (aborted) throw new Error('Antigravity turn cancelled.')
    const params = { cwd, mcpServers: browserMcp ? [browserMcp.server] : [] }
    const session = previousSession
      ? await call(acp.loadSession({ ...params, sessionId: previousSession }))
      : await call(acp.newSession(params))
    sessionId = previousSession ?? ('sessionId' in session ? session.sessionId as string : undefined)
    if (!sessionId) throw new Error('Antigravity did not return a session ID.')

    if (aborted) throw new Error('Antigravity turn cancelled.')
    streaming = true
    const result = await call(acp.prompt({ sessionId, prompt }))
    streaming = false
    transcript.finish()
    db.prepare(`
      INSERT INTO antigravity_sessions (conversation_id, cwd, session_id, last_message_id)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(conversation_id, cwd) DO UPDATE SET
        session_id = excluded.session_id, last_message_id = excluded.last_message_id
    `).run(request.conversationId, cwd, sessionId, userMessageId)
    if (aborted || result.stopReason === 'cancelled') {
      sink.end({ ok: false, reason: 'aborted' })
    } else if (result.stopReason === 'max_tokens' || result.stopReason === 'max_turn_requests') {
      sink.end({ ok: false, reason: 'error', message: 'Antigravity reached its turn limit.' })
    } else if (result.stopReason === 'refusal') {
      sink.end({ ok: false, reason: 'error', message: 'Antigravity stopped without completing the request.' })
    } else {
      sink.end({ ok: true, reason: 'completed' })
    }
  } catch (error) {
    transcript.finish()
    if (aborted) {
      sink.end({ ok: false, reason: 'aborted' })
    } else {
      const detail = error instanceof RequestError
        ? (error.data as { error?: { message?: unknown } } | undefined)?.error?.message
        : undefined
      const reason = redactHarnessLogText(typeof detail === 'string'
        ? detail : acpRequestError(error)?.message ?? (error instanceof Error ? error.message : String(error)))
      let message = reason
      if (/authentication required|not authenticated|no credentials/i.test(reason)) {
        await options.onAuthRequired?.().catch(() => {})
        message = 'Sign in to Antigravity in Settings → Agents and try again.'
      }
      sink.end({ ok: false, reason: 'error', message })
    }
  } finally {
    if (cancellationTimer) clearTimeout(cancellationTimer)
    for (const reply of permissions.values()) reply()
    activeRuns.delete(requestId)
    await browserMcp?.close().catch(() => undefined)
    const child = proc
    if (child) {
      child.stdin?.end()
      const timer = setTimeout(() => child.kill('SIGKILL'), 5000).unref()
      child.once('close', () => clearTimeout(timer))
    }
  }
}
