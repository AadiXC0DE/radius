import {
  ensureAgentChatSchema,
  openAgentChatDatabase,
  type AgentChatDatabase,
} from '@main/lib/chat/chat-sqlite.ts'

export class CursorAgentThreadStore {
  private readonly db: AgentChatDatabase

  constructor(db: AgentChatDatabase = openAgentChatDatabase()) {
    this.db = db
    ensureAgentChatSchema(this.db)
  }

  getCursorAgentId(conversationId: string): string | null {
    const row = this.db.prepare(`
      SELECT cursor_agent_id AS cursorAgentId
      FROM cursor_agent_threads
      WHERE conversation_id = ?
    `).get(conversationId) as { cursorAgentId?: unknown } | undefined
    return typeof row?.cursorAgentId === 'string' && row.cursorAgentId.trim()
      ? row.cursorAgentId
      : null
  }

  setCursorAgentId(conversationId: string, cursorAgentId: string, now = Date.now()): void {
    this.db.prepare(`
      INSERT INTO cursor_agent_threads (
        conversation_id,
        cursor_agent_id,
        created_at,
        updated_at
      ) VALUES (?, ?, ?, ?)
      ON CONFLICT(conversation_id) DO UPDATE SET
        cursor_agent_id = excluded.cursor_agent_id,
        updated_at = excluded.updated_at
    `).run(conversationId, cursorAgentId, now, now)
  }
}

let defaultStore: CursorAgentThreadStore | null = null

export function getCursorAgentThreadStore(): CursorAgentThreadStore {
  defaultStore ??= new CursorAgentThreadStore()
  return defaultStore
}
