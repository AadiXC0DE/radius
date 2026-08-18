import {
  ensureAgentChatSchema,
  openAgentChatDatabase,
  type AgentChatDatabase,
} from '@main/lib/chat/chat-sqlite.ts'

export interface CodexBridgeThreadRecord {
  conversationId: string
  codexThreadId: string
  createdAt: number
  updatedAt: number
}

export class CodexBridgeThreadStore {
  private readonly db: AgentChatDatabase

  constructor(db: AgentChatDatabase = openAgentChatDatabase()) {
    this.db = db
    ensureAgentChatSchema(this.db)
  }

  getCodexThreadId(conversationId: string): string | null {
    const row = this.db.prepare(`
      SELECT codex_thread_id AS codexThreadId
      FROM codex_bridge_threads
      WHERE conversation_id = ?
    `).get(conversationId) as { codexThreadId?: unknown } | undefined
    return typeof row?.codexThreadId === 'string' && row.codexThreadId.trim()
      ? row.codexThreadId
      : null
  }

  setCodexThreadId(conversationId: string, codexThreadId: string, now = Date.now()): void {
    this.db.prepare(`
      INSERT INTO codex_bridge_threads (
        conversation_id,
        codex_thread_id,
        created_at,
        updated_at
      ) VALUES (?, ?, ?, ?)
      ON CONFLICT(conversation_id) DO UPDATE SET
        codex_thread_id = excluded.codex_thread_id,
        updated_at = excluded.updated_at
    `).run(conversationId, codexThreadId, now, now)
  }
}

let defaultStore: CodexBridgeThreadStore | null = null

export function getCodexBridgeThreadStore(): CodexBridgeThreadStore {
  defaultStore ??= new CodexBridgeThreadStore()
  return defaultStore
}
