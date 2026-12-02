import { spawn } from 'node:child_process'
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

import type { RuntimeAgentTurnStartInput } from '@main/lib/agent-runtime/extensions/types.ts'
import { redactHarnessLogText } from '@main/lib/agent-runtime/harness-debug-log.ts'
import { defaultAgentChatDbPath, ensureAgentChatSchema, openAgentChatDatabase, type AgentChatDatabase } from '@main/lib/chat/chat-sqlite.ts'
import type { BrowserShellPermissionReplyPayload } from '@shared/chat/contracts'
import { startGeminiBrowserMcp } from './browser-mcp.ts'
import { geminiPrompt } from './input.ts'
import { resolveGeminiCliEntry } from './runtime.ts'
import { GeminiTranscript } from './transcript.ts'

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

export function replyToGeminiPermission(input: BrowserShellPermissionReplyPayload): boolean {
  const reply = activeRuns.get(input.requestId)?.permissions.get(input.permissionId)
  if (!reply) return false
  reply(input.decision)
  return true
}

export function abortGeminiTurn(requestId: string): void {
  activeRuns.get(requestId)?.abort()
}

export async function runGeminiTurn(input: RuntimeAgentTurnStartInput): Promise<void> {
  const { requestId, request, cwd, sink } = input
  const { model, chatMode, permissionMode } = request.context.runtime
  const runId = input.runId ?? requestId
  const transcript = new GeminiTranscript(input, runId)
  const permissions = new Map<string, PermissionReply>()
  let sessionId: string | undefined
  let streaming = false
  let aborted = false
  let cancellationTimer: NodeJS.Timeout | undefined
  let proc: ReturnType<typeof spawn> | undefined
  let browserMcp: Awaited<ReturnType<typeof startGeminiBrowserMcp>> | undefined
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
      SELECT session_id, last_message_id FROM gemini_cli_sessions WHERE conversation_id = ? AND cwd = ?
    `).get(request.conversationId, cwd) as { session_id: string; last_message_id: string | null } | undefined
    const userMessageId = (request.request.historyMessages ?? request.request.messages)
      .findLast((message) => message.role === 'user')?.id ?? null
    const replacingLast = Boolean(request.request.restartPolicy === 'replace-active' || request.request.replacesMessageId
      || (userMessageId && existing?.last_message_id === userMessageId))
    const previousSession = replacingLast ? undefined : existing?.session_id
    const prompt = await geminiPrompt(request, !previousSession)
    if (prompt.length === 0) throw new Error('Enter a message or attach a file to send to Gemini CLI.')
    if (aborted) throw new Error('Gemini turn cancelled.')
    const child = spawn(process.execPath, [resolveGeminiCliEntry(), '--acp'], {
      cwd,
      env: { ...process.env, ...input.environment, ELECTRON_RUN_AS_NODE: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })
    proc = child
    let diagnostic = ''
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      diagnostic = (diagnostic + chunk).slice(-8192)
    })
    const terminated = new Promise<never>((_, reject) => {
      child.once('error', reject)
      child.once('close', (code, signal) => {
        reject(new Error(`Gemini CLI exited (${code ?? signal ?? 'unknown'}).${diagnostic.trim() ? '\n' + diagnostic.trim() : ''}`))
      })
    })
    const call = <T>(response: Promise<T>): Promise<T> => Promise.race([response, terminated])
    const acp = new ClientSideConnection(() => ({
      async sessionUpdate(update) {
        // session/load replays Gemini history. Radius already journals its own history.
        if (streaming && update.sessionId === sessionId) transcript.update(update.update)
      },
      async requestPermission(params): Promise<RequestPermissionResponse> {
        if (!streaming || aborted || params.sessionId !== sessionId) {
          return { outcome: { outcome: 'cancelled' } }
        }
        const permissionId = randomUUID()
        // Use the one-time rejection if Gemini offers both rejection scopes.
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
    connection = acp
    const initialized = await call(acp.initialize({
      protocolVersion: PROTOCOL_VERSION,
      clientInfo: { name: 'radius', title: 'Radius', version: '1' },
      clientCapabilities: {},
    }))
    if (initialized.protocolVersion !== PROTOCOL_VERSION) throw new Error('Unsupported Gemini CLI protocol version.')

    if (chatMode !== 'plan') browserMcp = await startGeminiBrowserMcp(input)
    if (aborted) throw new Error('Gemini turn cancelled.')
    const params = { cwd, mcpServers: browserMcp ? [browserMcp.server] : [] }
    const session = previousSession
      ? await call(acp.loadSession({ ...params, sessionId: previousSession }))
      : await call(acp.newSession(params))
    sessionId = previousSession ?? ('sessionId' in session ? session.sessionId as string : undefined)
    if (!sessionId) throw new Error('Gemini CLI did not return a session ID.')

    if (aborted) throw new Error('Gemini turn cancelled.')
    const desiredMode = chatMode === 'plan' ? 'plan'
      : permissionMode === 'bypass' ? 'yolo'
        : permissionMode === 'auto-approve' ? 'autoEdit'
          : permissionMode === 'ask' ? 'default' : undefined
    if (desiredMode && desiredMode !== session.modes?.currentModeId) {
      await call(acp.setSessionMode({ sessionId, modeId: desiredMode }))
    }
    if (model !== 'native' && model !== session.models?.currentModelId) {
      await call(acp.unstable_setSessionModel({ sessionId, modelId: model }))
    }

    if (aborted) throw new Error('Gemini turn cancelled.')
    streaming = true
    const result = await call(acp.prompt({ sessionId, prompt }))
    streaming = false
    transcript.finish()
    db.prepare(`
      INSERT INTO gemini_cli_sessions (conversation_id, cwd, session_id, last_message_id)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(conversation_id, cwd) DO UPDATE SET
        session_id = excluded.session_id, last_message_id = excluded.last_message_id
    `).run(request.conversationId, cwd, sessionId, userMessageId)
    if (aborted || result.stopReason === 'cancelled') {
      sink.end({ ok: false, reason: 'aborted' })
    } else if (result.stopReason === 'max_tokens' || result.stopReason === 'max_turn_requests') {
      sink.end({ ok: false, reason: 'error', message: 'Gemini CLI reached its turn limit.' })
    } else if (result.stopReason === 'refusal') {
      sink.end({ ok: false, reason: 'error', message: 'Gemini CLI stopped without completing the request.' })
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
        ? detail : error instanceof Error ? error.message : String(error))
      const message = /auth|api key|credential/i.test(reason)
        ? `${reason} Run gemini in a Radius terminal and use /auth to connect Gemini CLI.`
        : reason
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
