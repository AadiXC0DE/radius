import {
  ensureAgentChatSchema,
  openAgentChatDatabase,
  type AgentChatDatabase,
  type StatementLike,
} from './chat-sqlite.ts'

import type {
  BrowserShellChatConversationIndexEntry,
  BrowserShellChatConversationWorkspaceKind,
  ChatConversationsUpsertRequest,
} from '@shared/chat/history-contracts'

const DEFAULT_CHAT_LABEL = 'New Chat'
const MAX_RECENT_CHAT_CONVERSATIONS = 80

function nonEmptyString(value: unknown): string | undefined {
  const normalized = typeof value === 'string' ? value.trim() : ''
  return normalized || undefined
}

function finiteTimestamp(value: unknown, fallback: number): number {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? Math.round(number) : fallback
}

function normalizeWorkspaceKind(value: unknown): BrowserShellChatConversationWorkspaceKind {
  return value === 'project' || value === 'scratch' || value === 'no-project'
    ? value
    : 'unknown'
}

function workspaceKindForScope(scopeId: string): BrowserShellChatConversationWorkspaceKind {
  if (scopeId.startsWith('scope:project:')) return 'project'
  if (scopeId.startsWith('no-project:')) return 'no-project'
  return 'unknown'
}

function rowString(row: Record<string, unknown>, key: string): string | undefined {
  return nonEmptyString(row[key])
}

function rowTimestamp(row: Record<string, unknown>, key: string): number | undefined {
  const value = Number(row[key])
  return Number.isFinite(value) && value > 0 ? value : undefined
}

function rowBoolean(row: Record<string, unknown>, key: string): boolean {
  return Number(row[key]) === 1
}

function toIndexEntry(row: Record<string, unknown>): BrowserShellChatConversationIndexEntry {
  const createdAt = rowTimestamp(row, 'created_at') ?? Date.now()
  const updatedAt = rowTimestamp(row, 'updated_at') ?? createdAt
  const lastUsedAt = rowTimestamp(row, 'last_used_at') ?? updatedAt
  const lastMessageAt = rowTimestamp(row, 'last_message_at')
  const projectId = rowString(row, 'project_id')
  const projectPath = rowString(row, 'project_path')
  const projectLabel = rowString(row, 'project_label')
  const profileId = rowString(row, 'profile_id')
  return {
    conversationId: rowString(row, 'conversation_id') ?? '',
    sessionId: rowString(row, 'session_id') ?? rowString(row, 'conversation_id') ?? '',
    scopeId: rowString(row, 'scope_id') ?? '',
    persistenceRootPath: rowString(row, 'persistence_root_path') ?? '',
    label: rowString(row, 'label') ?? DEFAULT_CHAT_LABEL,
    preview: rowString(row, 'preview') ?? '',
    createdAt,
    updatedAt,
    lastUsedAt,
    ...(lastMessageAt ? { lastMessageAt } : {}),
    workspaceKind: normalizeWorkspaceKind(rowString(row, 'workspace_kind')),
    ...(projectId ? { projectId } : {}),
    ...(projectPath ? { projectPath } : {}),
    ...(projectLabel ? { projectLabel } : {}),
    ...(profileId ? { profileId } : {}),
    archived: rowBoolean(row, 'archived'),
  }
}

function normalizeIndexEntry(
  entry: BrowserShellChatConversationIndexEntry,
): BrowserShellChatConversationIndexEntry | null {
  const conversationId = nonEmptyString(entry.conversationId)
  if (!conversationId) return null
  const sessionId = nonEmptyString(entry.sessionId) ?? conversationId
  const scopeId = nonEmptyString(entry.scopeId)
  if (!scopeId) return null
  const persistenceRootPath = nonEmptyString(entry.persistenceRootPath) ?? scopeId
  const now = Date.now()
  const createdAt = finiteTimestamp(entry.createdAt, now)
  const lastUsedAt = finiteTimestamp(entry.lastUsedAt, createdAt)
  const lastMessageAt = entry.lastMessageAt === undefined
    ? undefined
    : finiteTimestamp(entry.lastMessageAt, lastUsedAt)
  const updatedAt = finiteTimestamp(entry.updatedAt, lastMessageAt ?? lastUsedAt)
  const workspaceKind = normalizeWorkspaceKind(entry.workspaceKind)
  const projectId = nonEmptyString(entry.projectId)
  const projectPath = nonEmptyString(entry.projectPath)
  const projectLabel = nonEmptyString(entry.projectLabel)
  const profileId = nonEmptyString(entry.profileId)
  return {
    conversationId,
    sessionId,
    scopeId,
    persistenceRootPath,
    label: nonEmptyString(entry.label) ?? DEFAULT_CHAT_LABEL,
    preview: nonEmptyString(entry.preview) ?? '',
    createdAt,
    updatedAt: Math.max(updatedAt, lastUsedAt, lastMessageAt ?? 0),
    lastUsedAt,
    ...(lastMessageAt ? { lastMessageAt } : {}),
    workspaceKind,
    ...(projectId ? { projectId } : {}),
    ...(projectPath ? { projectPath } : {}),
    ...(projectLabel ? { projectLabel } : {}),
    ...(profileId ? { profileId } : {}),
    archived: entry.archived === true,
  }
}

type HistorySaveTouch = {
  scopeId: string
  sessionId: string
  persistenceRootPath: string
  updatedAt: number
}

export class SqliteChatConversationIndexStore {
  private readonly db: AgentChatDatabase
  private readonly upsertConversation: StatementLike
  private readonly touchConversation: StatementLike
  private readonly selectRecent: StatementLike
  private readonly selectByConversationId: StatementLike
  private readonly writeManyTransaction: (entries: BrowserShellChatConversationIndexEntry[]) => void

  constructor(db: AgentChatDatabase = openAgentChatDatabase()) {
    this.db = db
    ensureAgentChatSchema(this.db)
    this.upsertConversation = this.db.prepare(`
      INSERT INTO chat_conversations (
        conversation_id,
        session_id,
        scope_id,
        persistence_root_path,
        label,
        preview,
        created_at,
        updated_at,
        last_used_at,
        last_message_at,
        workspace_kind,
        project_id,
        project_path,
        project_label,
        profile_id,
        archived
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(conversation_id) DO UPDATE SET
        session_id = excluded.session_id,
        scope_id = excluded.scope_id,
        persistence_root_path = excluded.persistence_root_path,
        label = excluded.label,
        preview = CASE
          WHEN excluded.preview <> '' THEN excluded.preview
          ELSE chat_conversations.preview
        END,
        created_at = CASE
          WHEN chat_conversations.last_message_at IS NOT NULL AND excluded.last_message_at IS NULL
            THEN chat_conversations.created_at
          WHEN chat_conversations.last_message_at IS NULL AND excluded.last_message_at IS NOT NULL
            THEN excluded.created_at
          ELSE MIN(chat_conversations.created_at, excluded.created_at)
        END,
        updated_at = MAX(chat_conversations.updated_at, excluded.updated_at),
        last_used_at = MAX(chat_conversations.last_used_at, excluded.last_used_at),
        last_message_at = CASE
          WHEN excluded.last_message_at IS NULL THEN chat_conversations.last_message_at
          WHEN chat_conversations.last_message_at IS NULL THEN excluded.last_message_at
          ELSE MAX(chat_conversations.last_message_at, excluded.last_message_at)
        END,
        workspace_kind = CASE
          WHEN excluded.workspace_kind <> 'unknown' THEN excluded.workspace_kind
          ELSE chat_conversations.workspace_kind
        END,
        project_id = excluded.project_id,
        project_path = excluded.project_path,
        project_label = excluded.project_label,
        profile_id = COALESCE(excluded.profile_id, chat_conversations.profile_id),
        -- Only ever promote to archived; never demote. The renderer sync path
        -- always sends archived=0, so assigning excluded.archived directly
        -- would silently un-archive rows archived through any other path.
        archived = MAX(chat_conversations.archived, excluded.archived)
    `)
    this.touchConversation = this.db.prepare(`
      INSERT INTO chat_conversations (
        conversation_id,
        session_id,
        scope_id,
        persistence_root_path,
        label,
        preview,
        created_at,
        updated_at,
        last_used_at,
        last_message_at,
        workspace_kind,
        archived
      )
      VALUES (?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, 0)
      ON CONFLICT(conversation_id) DO UPDATE SET
        session_id = excluded.session_id,
        scope_id = excluded.scope_id,
        persistence_root_path = excluded.persistence_root_path,
        created_at = CASE
          WHEN chat_conversations.last_message_at IS NULL THEN excluded.created_at
          ELSE MIN(chat_conversations.created_at, excluded.created_at)
        END,
        updated_at = MAX(chat_conversations.updated_at, excluded.updated_at),
        last_used_at = MAX(chat_conversations.last_used_at, excluded.last_used_at),
        last_message_at = CASE
          WHEN chat_conversations.last_message_at IS NULL THEN excluded.last_message_at
          ELSE MAX(chat_conversations.last_message_at, excluded.last_message_at)
        END,
        workspace_kind = CASE
          WHEN chat_conversations.workspace_kind = 'unknown' THEN excluded.workspace_kind
          ELSE chat_conversations.workspace_kind
        END
    `)
    this.selectRecent = this.db.prepare(`
      SELECT
        conversation_id,
        session_id,
        scope_id,
        persistence_root_path,
        label,
        preview,
        created_at,
        updated_at,
        last_used_at,
        last_message_at,
        workspace_kind,
        project_id,
        project_path,
        project_label,
        profile_id,
        archived
      FROM chat_conversations
      WHERE archived = 0 AND last_message_at IS NOT NULL
      ORDER BY updated_at DESC, conversation_id DESC
      LIMIT ?
    `)
    this.selectByConversationId = this.db.prepare(`
      SELECT
        conversation_id,
        session_id,
        scope_id,
        persistence_root_path,
        label,
        preview,
        created_at,
        updated_at,
        last_used_at,
        last_message_at,
        workspace_kind,
        project_id,
        project_path,
        project_label,
        profile_id,
        archived
      FROM chat_conversations
      WHERE conversation_id = ?
    `)
    this.writeManyTransaction = this.db.transaction((entries: unknown) => {
      for (const entry of entries as BrowserShellChatConversationIndexEntry[]) {
        this.writeOne(entry)
      }
    }) as (entries: BrowserShellChatConversationIndexEntry[]) => void
  }

  upsertMany(request: ChatConversationsUpsertRequest): void {
    const entries = (Array.isArray(request.conversations) ? request.conversations : [])
      .map(normalizeIndexEntry)
      .filter((entry): entry is BrowserShellChatConversationIndexEntry => entry !== null)
    if (entries.length === 0) return
    this.writeManyTransaction(entries)
  }

  getByConversationId(conversationId: string): BrowserShellChatConversationIndexEntry | null {
    const normalized = nonEmptyString(conversationId)
    if (!normalized) return null
    const row = this.selectByConversationId.get(normalized) as Record<string, unknown> | undefined
    if (!row) return null
    const entry = toIndexEntry(row)
    return entry.conversationId && entry.scopeId ? entry : null
  }

  listRecent(limit = MAX_RECENT_CHAT_CONVERSATIONS): BrowserShellChatConversationIndexEntry[] {
    const normalizedLimit = Math.max(1, Math.min(MAX_RECENT_CHAT_CONVERSATIONS, Math.floor(limit)))
    return this.selectRecent
      .all(normalizedLimit)
      .map((row) => toIndexEntry(row as Record<string, unknown>))
      .filter((entry) => entry.conversationId && entry.scopeId && entry.persistenceRootPath)
  }

  touchFromHistorySave(touch: HistorySaveTouch): void {
    const sessionId = nonEmptyString(touch.sessionId)
    const scopeId = nonEmptyString(touch.scopeId)
    if (!sessionId || !scopeId) return
    const persistenceRootPath = nonEmptyString(touch.persistenceRootPath) ?? scopeId
    const updatedAt = finiteTimestamp(touch.updatedAt, Date.now())
    this.touchConversation.run(
      sessionId,
      sessionId,
      scopeId,
      persistenceRootPath,
      DEFAULT_CHAT_LABEL,
      updatedAt,
      updatedAt,
      updatedAt,
      updatedAt,
      workspaceKindForScope(scopeId),
    )
  }

  private writeOne(entry: BrowserShellChatConversationIndexEntry): void {
    this.upsertConversation.run(
      entry.conversationId,
      entry.sessionId,
      entry.scopeId,
      entry.persistenceRootPath,
      entry.label,
      entry.preview ?? '',
      entry.createdAt,
      entry.updatedAt,
      entry.lastUsedAt,
      entry.lastMessageAt ?? null,
      entry.workspaceKind,
      entry.projectId ?? null,
      entry.projectPath ?? null,
      entry.projectLabel ?? null,
      entry.profileId ?? null,
      entry.archived === true ? 1 : 0,
    )
  }
}

let defaultChatConversationIndexStore: SqliteChatConversationIndexStore | null = null

export function getChatConversationIndexStore(): SqliteChatConversationIndexStore {
  defaultChatConversationIndexStore ??= new SqliteChatConversationIndexStore()
  return defaultChatConversationIndexStore
}
