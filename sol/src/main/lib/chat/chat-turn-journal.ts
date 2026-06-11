import type { CanonicalSolAgentEvent } from '@inspector/chat-core'
import type { BrowserShellChatEndPayload } from '@shared/chat/contracts'
import {
  ensureAgentChatSchema,
  openAgentChatDatabase,
  type AgentChatDatabase,
  type StatementLike,
} from './chat-sqlite.ts'

export type ChatTurnStatus = 'running' | 'completed' | 'failed' | 'cancelled'

export interface ChatTurnRecord {
  id: string
  conversationId: string
  requestId: string
  status: ChatTurnStatus
  model: string
  createdAt: number
  completedAt?: number
  error?: string
}

export interface ChatTurnHydrationRecord extends ChatTurnRecord {
  events: CanonicalSolAgentEvent[]
  end?: BrowserShellChatEndPayload
}

export interface ChatTurnJournal {
  createTurn(record: ChatTurnRecord): void
  completeTurn(turnId: string, status: ChatTurnStatus, error?: string, completedAt?: number): void
  appendEvents(events: CanonicalSolAgentEvent[]): void
  flushTurn(turnId: string): void
  flushAll(): void
  getEventsAfter(turnId: string, afterSeq: number): CanonicalSolAgentEvent[]
  getConversationTurns(conversationId: string): ChatTurnHydrationRecord[]
  getEndPayload(turnId: string): BrowserShellChatEndPayload | undefined
}

const JOURNAL_FLUSH_DELAY_MS = 8
const JOURNAL_MAX_BATCH_SIZE = 64

export class SqliteChatTurnJournal implements ChatTurnJournal {
  private readonly db: AgentChatDatabase
  private readonly insertTurn: StatementLike
  private readonly completeTurnStmt: StatementLike
  private readonly insertEvent: StatementLike
  private readonly selectEventsAfter: StatementLike
  private readonly selectTurnsByConversation: StatementLike
  private readonly selectEventsForTurn: StatementLike
  private readonly selectTurn: StatementLike
  private readonly appendTransaction: (events: CanonicalSolAgentEvent[]) => void
  private readonly pendingEvents: CanonicalSolAgentEvent[] = []
  private flushTimer: NodeJS.Timeout | null = null

  constructor(db: AgentChatDatabase) {
    this.db = db
    ensureAgentChatSchema(this.db)

    this.insertTurn = this.db.prepare(`
      INSERT INTO turns (id, conversation_id, request_id, status, model, created_at, completed_at, error)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO NOTHING
    `)
    this.completeTurnStmt = this.db.prepare(`
      UPDATE turns
      SET status = ?, completed_at = ?, error = ?
      WHERE id = ?
    `)
    this.insertEvent = this.db.prepare(`
      INSERT OR IGNORE INTO events (turn_id, seq, event_id, kind, created_at, payload_json)
      VALUES (?, ?, ?, ?, ?, ?)
    `)
    this.selectEventsAfter = this.db.prepare(`
      SELECT payload_json FROM events
      WHERE turn_id = ? AND seq > ?
      ORDER BY seq ASC
    `)
    this.selectTurnsByConversation = this.db.prepare(`
      SELECT id, conversation_id, request_id, status, model, created_at, completed_at, error
      FROM turns
      WHERE conversation_id = ?
      ORDER BY created_at ASC, id ASC
    `)
    this.selectEventsForTurn = this.db.prepare(`
      SELECT payload_json FROM events
      WHERE turn_id = ?
      ORDER BY seq ASC
    `)
    this.selectTurn = this.db.prepare(`
      SELECT status, error, created_at, completed_at FROM turns WHERE id = ?
    `)
    const appendEvents = (events: CanonicalSolAgentEvent[]) => {
      for (const event of events) this.insertOneEvent(event)
    }
    this.appendTransaction = this.db.transaction(
      appendEvents as (...args: unknown[]) => void,
    ) as typeof appendEvents
  }

  createTurn(record: ChatTurnRecord): void {
    this.insertTurn.run(
      record.id,
      record.conversationId,
      record.requestId,
      record.status,
      record.model,
      record.createdAt,
      record.completedAt ?? null,
      record.error ?? null,
    )
  }

  completeTurn(turnId: string, status: ChatTurnStatus, error?: string, completedAt = Date.now()): void {
    this.flushTurn(turnId)
    this.completeTurnStmt.run(status, completedAt, error ?? null, turnId)
  }

  appendEvents(events: CanonicalSolAgentEvent[]): void {
    if (events.length === 0) return
    this.pendingEvents.push(...events)
    if (this.pendingEvents.length >= JOURNAL_MAX_BATCH_SIZE) {
      this.flushAll()
      return
    }
    this.scheduleFlush()
  }

  flushTurn(turnId: string): void {
    if (this.pendingEvents.length === 0) return
    const matching: CanonicalSolAgentEvent[] = []
    const remaining: CanonicalSolAgentEvent[] = []
    for (const event of this.pendingEvents) {
      if (event.turnId === turnId) matching.push(event)
      else remaining.push(event)
    }
    this.pendingEvents.length = 0
    this.pendingEvents.push(...remaining)
    this.writeBatch(matching)
    if (this.pendingEvents.length === 0) this.clearFlushTimer()
  }

  flushAll(): void {
    if (this.pendingEvents.length === 0) return
    const batch = this.pendingEvents.splice(0, this.pendingEvents.length)
    this.clearFlushTimer()
    this.writeBatch(batch)
  }

  getEventsAfter(turnId: string, afterSeq: number): CanonicalSolAgentEvent[] {
    const persisted = this.selectEventsAfter
      .all(turnId, afterSeq)
      .map((row) => JSON.parse(String((row as { payload_json: string }).payload_json)) as CanonicalSolAgentEvent)
    const persistedIds = new Set(persisted.map((event) => event.eventId))
    const pending = this.pendingEvents
      .filter((event) => event.turnId === turnId && event.seq > afterSeq && !persistedIds.has(event.eventId))
    const merged = new Map<string, CanonicalSolAgentEvent>()
    for (const event of [...persisted, ...pending].sort((a, b) => a.seq - b.seq)) {
      const key = `${event.seq}:${event.eventId}`
      if (!merged.has(key)) merged.set(key, event)
    }
    return [...merged.values()]
  }

  getConversationTurns(conversationId: string): ChatTurnHydrationRecord[] {
    this.flushAll()
    return this.selectTurnsByConversation
      .all(conversationId)
      .map((row) => {
        const record = row as {
          id: string
          conversation_id: string
          request_id: string
          status: ChatTurnStatus
          model: string
          created_at: number
          completed_at?: number | null
          error?: string | null
        }
        const events = this.selectEventsForTurn
          .all(record.id)
          .map((eventRow) =>
            JSON.parse(String((eventRow as { payload_json: string }).payload_json)) as CanonicalSolAgentEvent,
          )
        const base: ChatTurnHydrationRecord = {
          id: record.id,
          conversationId: record.conversation_id,
          requestId: record.request_id,
          status: record.status,
          model: record.model,
          createdAt: record.created_at,
          completedAt: record.completed_at ?? undefined,
          error: record.error ?? undefined,
          events,
        }
        const end = this.getEndPayload(record.id)
        return end ? { ...base, end } : base
      })
  }

  getEndPayload(turnId: string): BrowserShellChatEndPayload | undefined {
    const row = this.selectTurn.get(turnId) as {
      status?: ChatTurnStatus
      error?: string | null
      created_at?: number | null
      completed_at?: number | null
    } | undefined
    if (!row || row.status === 'running') return undefined
    const durationMs = row.status === 'cancelled' && row.created_at !== null && row.created_at !== undefined
      && row.completed_at !== null && row.completed_at !== undefined
      ? Math.max(0, row.completed_at - row.created_at)
      : undefined
    return {
      ok: row.status === 'completed',
      reason: row.status === 'completed'
        ? 'completed'
        : row.status === 'cancelled'
          ? 'aborted'
          : 'error',
      message: row.error ?? undefined,
      ...(durationMs !== undefined ? { durationMs } : {}),
    }
  }

  private insertOneEvent(event: CanonicalSolAgentEvent): void {
    this.insertEvent.run(
      event.turnId,
      event.seq,
      event.eventId,
      event.kind,
      event.createdAt,
      JSON.stringify(event),
    )
  }

  private scheduleFlush(): void {
    if (this.flushTimer) return
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null
      this.flushAll()
    }, JOURNAL_FLUSH_DELAY_MS)
    this.flushTimer.unref?.()
  }

  private clearFlushTimer(): void {
    if (!this.flushTimer) return
    clearTimeout(this.flushTimer)
    this.flushTimer = null
  }

  private writeBatch(events: CanonicalSolAgentEvent[]): void {
    if (events.length === 0) return
    this.appendTransaction(events)
  }
}

export function openChatTurnJournal(options: { dbPath?: string; db?: AgentChatDatabase } = {}): ChatTurnJournal {
  return new SqliteChatTurnJournal(openAgentChatDatabase(options))
}
