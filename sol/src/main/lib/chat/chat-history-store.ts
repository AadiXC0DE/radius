import { createHash } from 'node:crypto'

import {
  ensureAgentChatSchema,
  openAgentChatDatabase,
  type AgentChatDatabase,
  type StatementLike,
} from './chat-sqlite.ts'

export interface SqliteChatHistoryState {
  updatedAt: number
}

export interface SqliteChatHistoryMessage {
  id?: unknown
  role?: unknown
  [key: string]: unknown
}

export interface SqlitePersistedChatSession {
  messages: SqliteChatHistoryMessage[]
  persistence?: SqliteChatHistoryState
}

export interface SqliteChatHistoryLoadRequest {
  scopeId: string
  sessionId: string
  persistenceRootPath?: string
}

export interface SqliteChatHistorySaveRequest extends SqliteChatHistoryLoadRequest {
  state: SqlitePersistedChatSession
}

const historySaveQueues = new Map<string, Promise<void>>()

interface ChatHistoryKey {
  scopeId: string
  sessionId: string
  persistenceRootPath: string
  scopeHash: string
  sessionHash: string
}

function emptyChatHistory(): SqlitePersistedChatSession {
  return {
    messages: [],
    persistence: { updatedAt: 0 },
  }
}

function hashPart(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 24)
}

function historyKey(request: SqliteChatHistoryLoadRequest): ChatHistoryKey {
  const persistenceRootPath = request.persistenceRootPath?.trim() || request.scopeId
  return {
    scopeId: request.scopeId,
    sessionId: request.sessionId,
    persistenceRootPath,
    scopeHash: hashPart(persistenceRootPath),
    sessionHash: hashPart(request.sessionId),
  }
}

function normalizeChatHistory(value: unknown, fallbackUpdatedAt = 0): SqlitePersistedChatSession {
  const parsed = value as Partial<SqlitePersistedChatSession> | undefined
  const updatedAt = typeof parsed?.persistence?.updatedAt === 'number' && parsed.persistence.updatedAt > 0
    ? parsed.persistence.updatedAt
    : fallbackUpdatedAt
  return {
    messages: Array.isArray(parsed?.messages) ? parsed.messages : [],
    persistence: { updatedAt },
  }
}

function parsePersistedMessage(raw: string, source: string): SqliteChatHistoryMessage {
  try {
    return JSON.parse(raw) as SqliteChatHistoryMessage
  } catch (error) {
    throw new Error(`Invalid chat message JSON in ${source}`, { cause: error })
  }
}

function queueKey(key: ChatHistoryKey): string {
  return `${key.scopeHash}:${key.sessionHash}`
}

function enqueueHistorySave(key: ChatHistoryKey, task: () => Promise<void>): Promise<void> {
  const id = queueKey(key)
  const previous = historySaveQueues.get(id) ?? Promise.resolve()
  const next = previous.catch(() => undefined).then(task)
  historySaveQueues.set(id, next)
  next.then(
    () => {
      if (historySaveQueues.get(id) === next) historySaveQueues.delete(id)
    },
    () => {
      if (historySaveQueues.get(id) === next) historySaveQueues.delete(id)
    },
  )
  return next
}

export class SqliteChatHistoryStore {
  private readonly db: AgentChatDatabase
  private readonly selectSession: StatementLike
  private readonly selectMessages: StatementLike
  private readonly upsertSession: StatementLike
  private readonly deleteMessages: StatementLike
  private readonly insertMessage: StatementLike
  private readonly writeTransaction: (key: ChatHistoryKey, state: SqlitePersistedChatSession) => void

  constructor(db: AgentChatDatabase = openAgentChatDatabase()) {
    this.db = db
    ensureAgentChatSchema(this.db)
    this.selectSession = this.db.prepare(`
      SELECT updated_at FROM chat_sessions
      WHERE scope_hash = ? AND session_hash = ?
    `)
    this.selectMessages = this.db.prepare(`
      SELECT message_json FROM chat_messages
      WHERE scope_hash = ? AND session_hash = ?
      ORDER BY ordinal ASC
    `)
    this.upsertSession = this.db.prepare(`
      INSERT INTO chat_sessions (
        scope_hash,
        session_hash,
        scope_id,
        session_id,
        persistence_root_path,
        updated_at,
        created_at,
        memory_mode
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, 'enabled')
      ON CONFLICT(scope_hash, session_hash) DO UPDATE SET
        scope_id = excluded.scope_id,
        session_id = excluded.session_id,
        persistence_root_path = excluded.persistence_root_path,
        updated_at = excluded.updated_at
    `)
    this.deleteMessages = this.db.prepare(`
      DELETE FROM chat_messages
      WHERE scope_hash = ? AND session_hash = ?
    `)
    this.insertMessage = this.db.prepare(`
      INSERT INTO chat_messages (
        scope_hash,
        session_hash,
        ordinal,
        message_id,
        role,
        message_json
      )
      VALUES (?, ?, ?, ?, ?, ?)
    `)
    this.writeTransaction = this.db.transaction((key: unknown, state: unknown) => {
      this.writeHistory(key as ChatHistoryKey, state as SqlitePersistedChatSession)
    }) as (key: ChatHistoryKey, state: SqlitePersistedChatSession) => void
  }

  async load(request: SqliteChatHistoryLoadRequest): Promise<SqlitePersistedChatSession> {
    const key = historyKey(request)
    const session = this.selectSession.get(key.scopeHash, key.sessionHash) as { updated_at: number } | undefined
    if (!session) return emptyChatHistory()

    const messages = this.selectMessages
      .all(key.scopeHash, key.sessionHash)
      .map((row, index) => {
        const messageJson = String((row as { message_json: string }).message_json)
        return parsePersistedMessage(messageJson, `SQLite chat_messages row ${index}`)
      })
    return {
      messages,
      persistence: { updatedAt: session.updated_at },
    }
  }

  async save(request: SqliteChatHistorySaveRequest): Promise<void> {
    const key = historyKey(request)
    const normalized = normalizeChatHistory({
      messages: request.state.messages,
      persistence: request.state.persistence ?? { updatedAt: Date.now() },
    }, Date.now())
    if (normalized.messages.length === 0) return
    await enqueueHistorySave(key, async () => {
      this.writeTransaction(key, normalized)
    })
  }

  private writeHistory(
    key: ChatHistoryKey,
    state: SqlitePersistedChatSession,
  ): void {
    this.upsertSession.run(
      key.scopeHash,
      key.sessionHash,
      key.scopeId,
      key.sessionId,
      key.persistenceRootPath,
      state.persistence?.updatedAt ?? Date.now(),
      Date.now(),
    )
    this.deleteMessages.run(key.scopeHash, key.sessionHash)
    state.messages.forEach((message, index) => {
      this.insertMessage.run(
        key.scopeHash,
        key.sessionHash,
        index,
        typeof message.id === 'string' ? message.id : null,
        typeof message.role === 'string' ? message.role : null,
        JSON.stringify(message),
      )
    })
  }
}
