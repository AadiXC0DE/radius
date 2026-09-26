import { openChatTurnJournal } from './chat-turn-journal.ts'
import type { AgentChatDatabase } from './chat-sqlite.ts'
import { CHAT_TURN_VIEWPORT_PROJECTION_SCHEMA_VERSION, ChatTurnViewportProjector } from './chat-turn-viewport-projection.ts'
import { loadChatTurnRestorationLayouts } from './chat-turn-restoration-layout.ts'
import type { CanonicalRadiusAgentEvent } from '@inspector/chat-core'

const pendingByDatabase = new WeakMap<AgentChatDatabase, Map<string, Promise<void>>>()

/** Upgrade disposable legacy projections before the first history snapshot.
 * Bound the entire restore, not each turn, and yield through the journal visitor.
 */
async function rebuildLegacyLayouts(db: AgentChatDatabase, conversationId: string): Promise<void> {
  const candidates = db.prepare(`
    WITH recent AS (SELECT t.id, t.active_turn_index
    FROM turns t
    WHERE t.conversation_id = ? AND t.status != 'running'
      AND NOT EXISTS (SELECT 1 FROM turns newer WHERE newer.conversation_id = t.conversation_id
        AND newer.active_turn_index = t.active_turn_index
        AND (newer.created_at > t.created_at OR (newer.created_at = t.created_at AND newer.id > t.id)))
    ORDER BY t.active_turn_index DESC LIMIT 24),
    candidates AS (SELECT t.* FROM recent t LEFT JOIN turn_viewport_projections p ON p.turn_id = t.id
      WHERE p.turn_id IS NULL OR p.schema_version != ?)
    SELECT t.id, t.active_turn_index, COUNT(e.seq) AS event_count, COALESCE(MAX(e.seq), 0) AS last_seq,
      COALESCE(SUM(length(CAST(e.payload_json AS BLOB))), 0) AS payload_bytes
    FROM candidates t LEFT JOIN events e ON e.turn_id = t.id
    GROUP BY t.id ORDER BY t.active_turn_index DESC
  `).all(conversationId, CHAT_TURN_VIEWPORT_PROJECTION_SCHEMA_VERSION) as Array<{
    id: string; active_turn_index: number; event_count: number; last_seq: number; payload_bytes: number
  }>
  if (!candidates.length) return
  const journal = openChatTurnJournal({ db })
  let remainingEvents = 20_000
  let remainingBytes = 64 * 1024 * 1024
  const metadata = db.prepare('SELECT COUNT(*) AS count, COALESCE(MAX(seq), 0) AS seq FROM events WHERE turn_id = ?')
  for (const candidate of candidates) {
    if (candidate.event_count > remainingEvents || candidate.payload_bytes > remainingBytes) continue
    remainingEvents -= candidate.event_count
    remainingBytes -= candidate.payload_bytes
    const projector = new ChatTurnViewportProjector(candidate.active_turn_index)
    let batch: CanonicalRadiusAgentEvent[] = []
    let batchBytes = 0
    const flush = () => {
      projector.applyBatch(batch)
      batch = []
      batchBytes = 0
    }
    const visit = await journal.visitConversationTurnEventsAsync(conversationId, candidate.active_turn_index, {
      maxEventCount: candidate.event_count, maxPayloadBytes: candidate.payload_bytes,
    }, (event, bytes) => {
      batch.push(event)
      batchBytes += bytes
      if (batch.length >= 32 || batchBytes >= 256 * 1024) flush()
    })
    flush()
    if (!visit?.admitted || visit.parseFailed || visit.turn.id !== candidate.id || visit.turn.status === 'running') continue
    const current = metadata.get(candidate.id) as { count: number; seq: number }
    // The asynchronous visitor may yield to a late event or replacement turn.
    // Never stamp a partial replay with the journal's newer revision.
    if (current.count !== candidate.event_count || current.seq !== candidate.last_seq) continue
    journal.storeViewportProjection(candidate.id, CHAT_TURN_VIEWPORT_PROJECTION_SCHEMA_VERSION, JSON.stringify(projector.finish()))
  }
}

export async function prepareChatTurnRestorationLayouts(db: AgentChatDatabase, conversationId: string) {
  let pending = pendingByDatabase.get(db)
  if (!pending) {
    pending = new Map()
    pendingByDatabase.set(db, pending)
  }
  let preparation = pending.get(conversationId)
  if (!preparation) {
    preparation = rebuildLegacyLayouts(db, conversationId)
    pending.set(conversationId, preparation)
  }
  try {
    await preparation
  } finally {
    if (pending.get(conversationId) === preparation) pending.delete(conversationId)
  }
  return loadChatTurnRestorationLayouts(db, conversationId)
}
