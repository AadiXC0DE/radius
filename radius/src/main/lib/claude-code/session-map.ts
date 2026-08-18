import {
  ensureAgentChatSchema,
  openAgentChatDatabase,
  type AgentChatDatabase,
} from '@main/lib/chat/chat-sqlite.ts'

export interface ClaudeCodeSessionRecord {
  conversationId: string
  claudeSessionId: string
  createdAt: number
  updatedAt: number
}

export class ClaudeCodeSessionStore {
  private readonly db: AgentChatDatabase

  constructor(db: AgentChatDatabase = openAgentChatDatabase()) {
    this.db = db
    ensureAgentChatSchema(this.db)
  }

  getClaudeSessionId(conversationId: string): string | null {
    const row = this.db.prepare(`
      SELECT claude_session_id AS claudeSessionId
      FROM claude_code_sessions
      WHERE conversation_id = ?
    `).get(conversationId) as { claudeSessionId?: unknown } | undefined
    return typeof row?.claudeSessionId === 'string' && row.claudeSessionId.trim()
      ? row.claudeSessionId
      : null
  }

  setClaudeSessionId(conversationId: string, claudeSessionId: string, now = Date.now()): void {
    this.db.prepare(`
      INSERT INTO claude_code_sessions (
        conversation_id,
        claude_session_id,
        created_at,
        updated_at
      ) VALUES (?, ?, ?, ?)
      ON CONFLICT(conversation_id) DO UPDATE SET
        claude_session_id = excluded.claude_session_id,
        updated_at = excluded.updated_at
    `).run(conversationId, claudeSessionId, now, now)
  }
}

let defaultStore: ClaudeCodeSessionStore | null = null

export function getClaudeCodeSessionStore(): ClaudeCodeSessionStore {
  defaultStore ??= new ClaudeCodeSessionStore()
  return defaultStore
}
