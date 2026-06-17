import type { WebContents } from 'electron'
import { randomUUID } from 'node:crypto'

import {
  agentEventToCanonicalSolEvents,
  createCanonicalSolAgentEvent,
  type AgentEvent,
  type CanonicalSolAgentEvent,
  type SolAgentEventKind,
} from '@inspector/chat-core'
import {
  CHAT_AUTH_FALLBACK_EVENT,
  chatTurnEndChannel,
  chatTurnEventsChannel,
  type BrowserShellChatAuthFallbackPayload,
  type BrowserShellChatEndPayload,
  type BrowserShellChatTurnContinueRequest,
  type BrowserShellChatTurnContinueResponse,
  type BrowserShellChatTurnCancelRequest,
  type BrowserShellChatTurnEventsPayload,
  type BrowserShellChatTurnHydrateRequest,
  type BrowserShellChatTurnHydrateResponse,
  type BrowserShellChatTurnResumeRequest,
  type BrowserShellChatTurnResumeResponse,
  type BrowserShellChatTurnStartRequest,
  type BrowserShellChatTurnStartResponse,
  type BrowserShellChatTurnSteerRequest,
  type BrowserShellChatTurnSteerResponse,
  type BrowserShellPermissionReplyPayload,
} from '@shared/chat/contracts'
import {
  buildStoppedChatStatusNoticePayload,
  getStoppedChatStatusEventId,
} from '@shared/chat/stopped-turn'
import { parsePiRuntimeModelForDefaultProvider } from '@shared/pi/codex-models'

import { resolveCwdForChat } from '@main/lib/chat/chat-cwd'
import { getNativeSettingsPreferences } from '@main/features/settings/settings-preferences-store'
import { cancelPermissionsForRequest } from '@main/lib/agent-runtime/permission-router'
import {
  createBrowserHarnessControlLease,
  refreshBrowserHarnessControlLease,
  releaseBrowserHarnessControlLease,
} from '@main/features/browser-harness/rpc/browser-harness-control-lease'
import {
  hideBrowserHarnessCursorForLease,
  registerBrowserHarnessCursorTurn,
  unregisterBrowserHarnessCursorTurn,
} from '@main/features/browser-harness/cursor/browser-harness-cursor'
import { abortPiRun, runPiChat, steerPiRun } from '@main/lib/pi/pi-runner'
import { normalizeProviderImagesForPi } from './image-normalization'
import { startSolMemoryStartupTask } from '@main/lib/memory/memory-pipeline'
import { memoryThreadIdForChatIdentity } from '@main/lib/memory/memory-sqlite'
import { recordMemoryUsageFromCanonicalEvents } from '@main/lib/memory/memory-usage'
import { isPrivateBrowsingProfileId } from '@main/features/private-browsing/private-browsing'
import type { SolAgentHostBrowserHarnessControlLease } from '@shared/agent-runtime/agent-host-contracts'
import {
  openChatTurnJournal,
  type ChatTurnJournal,
  type ChatTurnStatus,
  type ChatTurnFileChangeRecord,
} from './chat-turn-journal'
import {
  persistChatTurnCompletedHistory,
  persistChatTurnStartedHistory,
} from './chat-turn-history-sync'

const HEARTBEAT_INTERVAL_MS = 15_000

function requestHasUserInput(request: BrowserShellChatTurnStartRequest): boolean {
  return (request.request.messages ?? []).some((message) => {
    if (message.role !== 'user') return false
    const parts = Array.isArray(message.parts) ? message.parts : []
    return parts.some((part) => {
      if (!part || typeof part !== 'object') return false
      const typed = part as { type?: unknown; text?: unknown }
      if (typeof typed.text === 'string') return typed.text.trim().length > 0
      return typeof typed.type === 'string'
    })
  })
}

function latestUserTextFromRequest(request: BrowserShellChatTurnStartRequest): string {
  const messages = request.request.messages ?? []
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role !== 'user') continue
    const text = (message.parts ?? [])
      .map((part) => {
        if (!part || typeof part !== 'object') return ''
        const typed = part as { type?: unknown; text?: unknown }
        if (typed.type !== 'text' || typeof typed.text !== 'string') return ''
        return typed.text
      })
      .join('\n')
      .trim()
    if (text) return text
  }
  return ''
}

function steerImagesFromRequest(
  request: BrowserShellChatTurnStartRequest,
): NonNullable<BrowserShellChatTurnSteerRequest['images']> | undefined {
  const attachments = (request.request as { imageAttachments?: unknown }).imageAttachments
  if (!Array.isArray(attachments)) return undefined
  const images = attachments.flatMap((attachment) => {
    if (!attachment || typeof attachment !== 'object') return []
    const typed = attachment as { dataUrl?: unknown; mimeType?: unknown }
    const dataUrl = typeof typed.dataUrl === 'string' ? typed.dataUrl : ''
    const mimeType = typeof typed.mimeType === 'string' ? typed.mimeType : ''
    const match = /^data:([^;,]+);base64,(.*)$/s.exec(dataUrl)
    if (!match) return []
    return [{
      type: 'image' as const,
      mimeType: mimeType || match[1],
      data: match[2],
    }]
  })
  return images.length > 0 ? images : undefined
}

function memoryThreadIdForRequest(request: BrowserShellChatTurnStartRequest): string {
  return memoryThreadIdForChatIdentity({
    scopeId: request.context.identity.scopeId,
    sessionId: request.context.identity.sessionId,
    persistenceRootPath: request.context.identity.persistenceRootPath,
  })
}

function shouldStartMemoryTaskForTurn(request: BrowserShellChatTurnStartRequest): boolean {
  if (!requestHasUserInput(request)) return false
  const profileId = request.context.identity.profileId
  return !(profileId && isPrivateBrowsingProfileId(profileId))
}

interface ActiveTurn {
  requestId: string
  conversationId: string
  turnId: string
  runId: string
  modelId: string
  startedAt: number
  webContents: WebContents
  nextSeq: number
  emittedTerminalEventKinds: Set<ActiveTurnTerminalEventKind>
  cwd: string
  request: BrowserShellChatTurnStartRequest
  phase: ActiveTurnPhase
  controlLease: SolAgentHostBrowserHarnessControlLease
  pendingPermissions: Map<string, { toolId?: string; request?: unknown }>
  heartbeat: NodeJS.Timeout
}

function resolveRuntimeCwd(request: Pick<BrowserShellChatTurnStartRequest, 'context' | 'sessionId' | 'chatTitle'>): string {
  const identity = request.context.identity
  const projectPath = identity.projectPath?.trim()
  if (projectPath) return projectPath
  const cwdPath = identity.cwdPath?.trim()
  if (cwdPath) return cwdPath
  return resolveCwdForChat(request.sessionId, request.chatTitle)
}

function turnStatusFromEnd(payload: BrowserShellChatEndPayload): ChatTurnStatus {
  if (payload.ok) return 'completed'
  if (payload.reason === 'aborted') return 'cancelled'
  return 'failed'
}

type ActiveTurnPhase = 'starting' | 'launching' | 'running' | 'canceling' | 'ended'
type ActiveTurnTerminalEventKind = Extract<SolAgentEventKind, 'turn.completed' | 'turn.error'>

function isTurnSteerable(active: { phase: ActiveTurnPhase }): boolean {
  return active.phase === 'running'
}

function isTerminalTurnEventKind(kind: SolAgentEventKind): kind is ActiveTurnTerminalEventKind {
  return kind === 'turn.completed' || kind === 'turn.error'
}

export class ChatTurnService {
  private readonly activeByRequestId = new Map<string, ActiveTurn>()
  private readonly activeByTurnId = new Map<string, ActiveTurn>()
  private readonly journal: ChatTurnJournal

  constructor(journal: ChatTurnJournal = openChatTurnJournal()) {
    this.journal = journal
  }

  async startTurn(
    request: BrowserShellChatTurnStartRequest,
    webContents: WebContents,
  ): Promise<BrowserShellChatTurnStartResponse> {
    const cwd = resolveRuntimeCwd(request)
    const existingActive = this.findActiveTurnForRequest(request, cwd)
    if (existingActive) return await this.steerActiveTurnFromStartRequest(existingActive, request)

    const selectedModel = parsePiRuntimeModelForDefaultProvider(
      request.context.runtime.model?.trim() || request.request.model?.trim(),
      getNativeSettingsPreferences().defaultInferenceProvider,
    )
    const modelId = selectedModel.runtimeModelId
    const turnId = `turn-${randomUUID()}`
    const runId = `pi-run-${randomUUID()}`
    const now = Date.now()
    const controlLease = createBrowserHarnessControlLease({
      requestId: request.requestId,
      turnId,
      now,
    })
    const active: ActiveTurn = {
      requestId: request.requestId,
      conversationId: request.conversationId,
      turnId,
      runId,
      modelId,
      startedAt: now,
      webContents,
      nextSeq: 1,
      emittedTerminalEventKinds: new Set(),
      cwd,
      request,
      phase: 'starting',
      controlLease,
      pendingPermissions: new Map(),
      heartbeat: setInterval(() => {
        this.appendServiceEvent(active, 'turn.heartbeat', { message: 'The inference provider is still working.' })
      }, HEARTBEAT_INTERVAL_MS),
    }
    active.heartbeat.unref()

    this.journal.createTurn({
      id: turnId,
      conversationId: request.conversationId,
      requestId: request.requestId,
      status: 'running',
      model: modelId,
      createdAt: now,
    })
    void persistChatTurnStartedHistory(request).catch((error) => {
      console.warn('[chat-turn-service] failed to persist started chat history:', error instanceof Error ? error.message : String(error))
    })
    this.activeByRequestId.set(request.requestId, active)
    this.activeByTurnId.set(turnId, active)
    registerBrowserHarnessCursorTurn(controlLease, webContents)
    if (shouldStartMemoryTaskForTurn(request)) {
      startSolMemoryStartupTask({ currentThreadId: memoryThreadIdForRequest(request) })
    }

    const initial = this.appendServiceEvent(active, 'turn.started', {
      requestId: request.requestId,
      model: modelId,
      provider: 'pi',
    })

    return {
      ok: true,
      requestId: request.requestId,
      turnId,
      events: initial,
    }
  }

  continueTurn(request: BrowserShellChatTurnContinueRequest): BrowserShellChatTurnContinueResponse {
    const active = this.activeByTurnId.get(request.turnId)
    if (!active) return { ok: false, error: 'Unknown chat turn.' }
    if (active.phase === 'launching' || active.phase === 'running') return { ok: true }
    if (active.phase !== 'starting') return { ok: false, error: 'Chat turn is no longer accepting work.' }
    refreshBrowserHarnessControlLease(active.controlLease)
    active.phase = 'launching'

    setImmediate(() => {
      if (active.phase === 'canceling') {
        this.endTurn(active, { ok: false, reason: 'aborted' })
        return
      }
      if (active.phase === 'ended') return
      active.phase = 'running'
      void this.runPiTurn(active, active.request, active.cwd).catch((error) => {
        this.endTurn(active, {
          ok: false,
          reason: 'error',
          message: error instanceof Error ? error.message : String(error),
        })
      })
    })
    return { ok: true }
  }

  resumeTurn(request: BrowserShellChatTurnResumeRequest): BrowserShellChatTurnResumeResponse {
    const active = this.activeByTurnId.get(request.turnId)
    if (active) refreshBrowserHarnessControlLease(active.controlLease)
    return {
      ok: true,
      events: this.journal.getEventsAfter(request.turnId, request.afterSeq),
      end: this.journal.getEndPayload(request.turnId),
    }
  }

  hydrateConversation(request: BrowserShellChatTurnHydrateRequest): BrowserShellChatTurnHydrateResponse {
    const conversationId = request.conversationId.trim()
    if (!conversationId) return { ok: false, turns: [], error: 'Missing conversation id.' }
    return {
      ok: true,
      turns: this.journal.getConversationTurns(conversationId).map((turn) => {
        const isLiveRunningTurn = turn.status === 'running' && this.activeByTurnId.has(turn.id)
        const status = turn.status === 'running' && !isLiveRunningTurn ? 'failed' : turn.status
        const staleError = 'Chat turn ended before Sol recorded completion.'
        const error = status === 'failed' && turn.status === 'running'
          ? turn.error ?? staleError
          : turn.error
        return {
          turnId: turn.id,
          requestId: turn.requestId,
          status,
          model: turn.model,
          createdAt: turn.createdAt,
          completedAt: turn.completedAt,
          error,
          events: turn.events,
          end: turn.end ?? (status === 'failed' && turn.status === 'running'
            ? { ok: false, reason: 'error', message: error }
            : undefined),
        }
      }),
    }
  }

  getFileChangesForTurn(turnId: string, projectPath?: string | null): ChatTurnFileChangeRecord[] {
    return this.journal.getFileChangesForTurn(turnId, projectPath)
  }

  cancelTurn(request: BrowserShellChatTurnCancelRequest): void {
    const active = request.turnId
      ? this.activeByTurnId.get(request.turnId)
      : request.requestId
        ? this.activeByRequestId.get(request.requestId)
        : undefined
    if (!active) return
    if (active.phase === 'canceling' || active.phase === 'ended') return
    const shouldEndWithoutRuntime = active.phase === 'starting' || active.phase === 'launching'
    active.phase = 'canceling'
    this.cancelPendingPermissions(active)
    hideBrowserHarnessCursorForLease(active.controlLease)
    cancelPermissionsForRequest(active.requestId)
    abortPiRun(active.requestId)
    if (shouldEndWithoutRuntime) {
      this.endTurn(active, { ok: false, reason: 'aborted' })
    }
  }

  async steerTurn(request: BrowserShellChatTurnSteerRequest): Promise<BrowserShellChatTurnSteerResponse> {
    const active = this.activeByTurnId.get(request.turnId)
    if (!active || active.requestId !== request.requestId || !isTurnSteerable(active)) {
      return { ok: false, error: 'Unknown active chat turn.' }
    }

    const message = request.message.trim()
    if (!message && !request.images?.length) {
      return { ok: false, error: 'Cannot steer with an empty message.' }
    }

    const normalizedImages = await normalizeProviderImagesForPi(request.images)
    const steeredMessage = [message, ...normalizedImages.sourceTextParts]
      .filter((part) => part.trim())
      .join('\n\n')
    if (!steeredMessage && !normalizedImages.images?.length) {
      return { ok: false, error: 'Cannot steer without text or a supported image attachment.' }
    }
    this.appendServiceEvent(active, 'system.notice', {
      level: 'info',
      message: 'Steered conversation',
      display: 'status',
    })
    steerPiRun(active.requestId, steeredMessage, normalizedImages.images)
    return { ok: true }
  }

  recordPermissionResolved(payload: BrowserShellPermissionReplyPayload): void {
    const active = this.activeByRequestId.get(payload.requestId)
    if (!active) return
    const pending = active.pendingPermissions.get(payload.permissionId)
    active.pendingPermissions.delete(payload.permissionId)
    this.appendServiceEvent(active, 'permission.resolved', {
      permissionId: payload.permissionId,
      decision: payload.decision,
      guidance: payload.guidance,
      toolId: pending?.toolId,
      request: pending?.request,
    }, 'completed')
  }

  private async runPiTurn(active: ActiveTurn, request: BrowserShellChatTurnStartRequest, cwd: string): Promise<void> {
    await runPiChat({
      requestId: request.requestId,
      chatId: request.sessionId,
      cwd,
      request,
      runId: active.runId,
      sink: {
        emitEvent: (event, eventModelId) => {
          active.modelId = eventModelId
          this.appendAgentEvent(active, event)
        },
        authFallback: (message) => {
          this.sendAuthFallback(active, message)
        },
        end: (payload) => {
          this.endTurn(active, payload)
        },
      },
      browserHarnessControlLease: active.controlLease,
    })
  }

  private findActiveTurnForRequest(request: BrowserShellChatTurnStartRequest, cwd: string): ActiveTurn | null {
    for (const active of this.activeByTurnId.values()) {
      if (!isTurnSteerable(active)) continue
      if (active.conversationId !== request.conversationId) continue
      if (active.cwd !== cwd) continue
      if (active.request.context.identity.sessionId !== request.context.identity.sessionId) continue
      return active
    }
    return null
  }

  private async steerActiveTurnFromStartRequest(
    active: ActiveTurn,
    request: BrowserShellChatTurnStartRequest,
  ): Promise<BrowserShellChatTurnStartResponse> {
    const message = latestUserTextFromRequest(request)
    const images = steerImagesFromRequest(request)
    if (message || images?.length) {
      const response = await this.steerTurn({
        turnId: active.turnId,
        requestId: active.requestId,
        message,
        ...(images?.length ? { images } : {}),
      })
      if (!response.ok) return { ok: false, error: response.error }
    }
    refreshBrowserHarnessControlLease(active.controlLease)
    return {
      ok: true,
      requestId: active.requestId,
      turnId: active.turnId,
      events: this.journal.getEventsAfter(active.turnId, 0),
    }
  }

  private appendAgentEvent(active: ActiveTurn, event: AgentEvent): CanonicalSolAgentEvent[] {
    const projectPath = active.request.context.identity.projectPath ?? active.cwd
    const events = agentEventToCanonicalSolEvents(event, {
      conversationId: active.conversationId,
      turnId: active.turnId,
      runId: active.runId,
      source: 'pi',
      nextSeq: () => active.nextSeq++,
    }).map((solEvent) => solEvent.kind === 'file.patch.updated'
      ? {
          ...solEvent,
          payload: {
            ...solEvent.payload,
            projectPath,
          },
        }
      : solEvent)
    for (const solEvent of events) {
      if (solEvent.kind === 'permission.requested') {
        const permissionId = typeof solEvent.payload.permissionId === 'string'
          ? solEvent.payload.permissionId
          : solEvent.eventId
        active.pendingPermissions.set(permissionId, {
          toolId: typeof solEvent.payload.toolId === 'string' ? solEvent.payload.toolId : undefined,
          request: solEvent.payload.request,
        })
      }
      if (isTerminalTurnEventKind(solEvent.kind)) {
        active.emittedTerminalEventKinds.add(solEvent.kind)
      }
    }
    recordMemoryUsageFromCanonicalEvents(events)
    this.persistAndBroadcast(active, events)
    return events
  }

  private appendServiceEvent(
    active: ActiveTurn,
    kind: SolAgentEventKind,
    payload: Record<string, unknown> = {},
    status?: CanonicalSolAgentEvent['status'],
    eventId?: string,
  ): CanonicalSolAgentEvent[] {
    if (isTerminalTurnEventKind(kind) && active.emittedTerminalEventKinds.has(kind)) return []
    const event = createCanonicalSolAgentEvent({
      conversationId: active.conversationId,
      turnId: active.turnId,
      seq: active.nextSeq++,
      eventId,
      kind,
      status,
      source: 'pi',
      runId: active.runId,
      payload,
    })
    if (isTerminalTurnEventKind(kind)) {
      active.emittedTerminalEventKinds.add(kind)
    }
    this.persistAndBroadcast(active, [event])
    return [event]
  }

  private endTurn(active: ActiveTurn, payload: BrowserShellChatEndPayload): void {
    if (!this.activeByTurnId.has(active.turnId)) return
    active.phase = 'ended'
    const status = turnStatusFromEnd(payload)
    const completedAt = Date.now()
    const endPayload: BrowserShellChatEndPayload = status === 'cancelled'
      ? {
          ...payload,
          durationMs: payload.durationMs ?? Math.max(0, completedAt - active.startedAt),
        }
      : payload
    if (status === 'cancelled') this.cancelPendingPermissions(active)
    if (status === 'cancelled') {
      this.appendServiceEvent(
        active,
        'system.notice',
        buildStoppedChatStatusNoticePayload(endPayload.durationMs),
        'cancelled',
        getStoppedChatStatusEventId(active.turnId),
      )
    }
    if (status === 'failed') {
      this.appendServiceEvent(active, 'turn.error', {
        message: endPayload.message ?? 'Inference provider turn failed.',
      }, 'failed')
    }
    this.appendServiceEvent(active, 'turn.completed', {
      exitCode: status === 'completed' ? 0 : status === 'cancelled' ? 130 : 1,
      reason: endPayload.reason,
    }, status === 'completed' ? 'completed' : status === 'cancelled' ? 'cancelled' : 'failed')
    this.journal.completeTurn(active.turnId, status, endPayload.message, completedAt)
    const events = this.journal.getEventsAfter(active.turnId, 0)
    void persistChatTurnCompletedHistory(active.request, events, endPayload).catch((error) => {
      console.warn('[chat-turn-service] failed to persist completed chat history:', error instanceof Error ? error.message : String(error))
    })
    this.sendEnd(active, endPayload)
    this.disposeActiveTurn(active)
  }

  private cancelPendingPermissions(active: ActiveTurn): void {
    for (const [permissionId, pending] of active.pendingPermissions) {
      this.appendServiceEvent(active, 'permission.cancelled', {
        permissionId,
        toolId: pending.toolId,
        request: pending.request,
      }, 'cancelled')
    }
    active.pendingPermissions.clear()
  }

  private persistAndBroadcast(active: ActiveTurn, events: CanonicalSolAgentEvent[]): void {
    if (events.length === 0) return
    this.journal.appendEvents(events)
    if (active.webContents.isDestroyed()) return
    const payload: BrowserShellChatTurnEventsPayload = {
      turnId: active.turnId,
      events,
    }
    active.webContents.send(chatTurnEventsChannel(active.turnId), payload)
  }

  private sendEnd(active: ActiveTurn, payload: BrowserShellChatEndPayload): void {
    if (active.webContents.isDestroyed()) return
    active.webContents.send(chatTurnEndChannel(active.turnId), payload)
  }

  private sendAuthFallback(active: ActiveTurn, message: string): void {
    if (active.webContents.isDestroyed()) return
    const payload: BrowserShellChatAuthFallbackPayload = {
      sourceChatId: active.conversationId,
      reason: 'no-stored-tokens',
      message,
    }
    active.webContents.send(CHAT_AUTH_FALLBACK_EVENT, payload)
  }

  private disposeActiveTurn(active: ActiveTurn): void {
    clearInterval(active.heartbeat)
    unregisterBrowserHarnessCursorTurn(active.controlLease)
    releaseBrowserHarnessControlLease(active.controlLease)
    this.activeByRequestId.delete(active.requestId)
    this.activeByTurnId.delete(active.turnId)
  }
}

export const chatTurnService = new ChatTurnService()
