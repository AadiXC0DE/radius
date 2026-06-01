import {
  openSqliteDatabase,
  type SqliteDatabaseLike,
  type StatementLike,
} from '../persistence/sqlite-database.ts'
import { solBrowserStatePath } from '../persistence/sol-browser-state.ts'
import { ensureSolMemorySchema } from '../memory/memory-sqlite.ts'

export type AgentChatDatabase = SqliteDatabaseLike
export type { StatementLike }

export function defaultAgentChatDbPath(): string {
  return solBrowserStatePath('agent-chat.sqlite')
}

export function openAgentChatDatabase(options: {
  dbPath?: string
  db?: AgentChatDatabase
} = {}): AgentChatDatabase {
  if (options.db) return openSqliteDatabase(options)
  return openSqliteDatabase({
    ...options,
    dbPath: options.dbPath ?? defaultAgentChatDbPath(),
  })
}

export function ensureAgentChatSchema(db: AgentChatDatabase): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS turns (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      request_id TEXT NOT NULL,
      status TEXT NOT NULL,
      model TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      completed_at INTEGER,
      error TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_chat_turns_request_id ON turns(request_id);

    CREATE TABLE IF NOT EXISTS events (
      turn_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      event_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      PRIMARY KEY (turn_id, seq),
      UNIQUE (turn_id, event_id)
    );
    CREATE INDEX IF NOT EXISTS idx_agent_chat_events_turn_seq ON events(turn_id, seq);

    CREATE TABLE IF NOT EXISTS chat_sessions (
      scope_hash TEXT NOT NULL,
      session_hash TEXT NOT NULL,
      scope_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      persistence_root_path TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      memory_mode TEXT NOT NULL DEFAULT 'enabled',
      PRIMARY KEY (scope_hash, session_hash)
    );
    CREATE INDEX IF NOT EXISTS idx_agent_chat_sessions_updated_at ON chat_sessions(updated_at);

    CREATE TABLE IF NOT EXISTS chat_messages (
      scope_hash TEXT NOT NULL,
      session_hash TEXT NOT NULL,
      ordinal INTEGER NOT NULL,
      message_id TEXT,
      role TEXT,
      message_json TEXT NOT NULL,
      PRIMARY KEY (scope_hash, session_hash, ordinal),
      FOREIGN KEY (scope_hash, session_hash)
        REFERENCES chat_sessions(scope_hash, session_hash)
        ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_agent_chat_messages_session ON chat_messages(scope_hash, session_hash, ordinal);
  `)
  ensureSolMemorySchema(db)
}
