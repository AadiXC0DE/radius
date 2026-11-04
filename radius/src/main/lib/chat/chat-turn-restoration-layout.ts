import { createHash } from 'node:crypto'
import type { ChatTurnRenderSource } from '@inspector/chat-core'
import * as manifestModule from '../../../../../packages/chat-core/src/agent/chat-turn-render-manifest.ts'
import { CHAT_TURN_VIEWPORT_PROJECTION_SCHEMA_VERSION, parseChatTurnViewportProjection } from './chat-turn-viewport-projection.ts'
import type { AgentChatDatabase } from './chat-sqlite.ts'

const { buildChatTurnRestorationSource, isChatTurnRestorationSource, CHAT_TURN_RESTORATION_SOURCE_MAX_CHARS } =
  (Reflect.get(manifestModule, 'default') ?? manifestModule) as typeof manifestModule

export function restorationSourceJsonFromProjection(projectionJson: string): string | null {
  try {
    const projection = parseChatTurnViewportProjection(projectionJson)
    const source = projection && buildChatTurnRestorationSource(projection.agentRuns)
    if (!source || !projection) return null
    const latestAssistant = projection.agentRuns.filter((run) => run.origin !== 'agent')
      .flatMap((run) => run.items).reverse()
      .find((item) => item.kind === 'assistant' && item.text.trim())
    // The last durable assistant can be a progress message inside Worked when
    // the turn ends in tools/reconnects. Match its identity without retaining
    // collapsed work text in the compact layout source.
    const assistantTextHash = latestAssistant?.kind === 'assistant'
      ? restorationAssistantTextHash(latestAssistant.text) : ''
    const json = JSON.stringify({ ...source, assistantTextHash })
    return json.length <= CHAT_TURN_RESTORATION_SOURCE_MAX_CHARS ? json : null
  } catch {
    return null
  }
}

export function restorationAssistantTextHash(text: string): string {
  return createHash('sha256').update(text.trim()).digest('hex')
}

export interface RestoredTurnLayout {
  turnId: string
  revision: string
  source: ChatTurnRenderSource
  assistantTextHash?: string
}

/** Read only compact geometry for normal restoration. Legacy backfill is bounded. */
export function loadChatTurnRestorationLayouts(db: AgentChatDatabase, conversationId: string): Map<number, RestoredTurnLayout> {
  const layouts = new Map<number, RestoredTurnLayout>()
  const candidates = db.prepare(`
    SELECT t.id, t.active_turn_index, p.event_count, p.last_event_seq,
      octet_length(p.restoration_source_json) AS source_bytes,
      octet_length(p.projection_json) AS projection_bytes
    FROM turns t JOIN turn_viewport_projections p ON p.turn_id = t.id
    WHERE t.conversation_id = ? AND t.status != 'running' AND p.schema_version = ?
      AND NOT EXISTS (SELECT 1 FROM turns newer WHERE newer.conversation_id = t.conversation_id
        AND newer.active_turn_index = t.active_turn_index
        AND (newer.created_at > t.created_at OR (newer.created_at = t.created_at AND newer.id > t.id)))
      AND p.event_count = (SELECT COUNT(*) FROM events WHERE turn_id = t.id)
      AND p.last_event_seq = (SELECT COALESCE(MAX(seq), 0) FROM events WHERE turn_id = t.id)
    ORDER BY t.active_turn_index DESC LIMIT 24
  `).all(conversationId, CHAT_TURN_VIEWPORT_PROJECTION_SCHEMA_VERSION) as Array<{
    id: string; active_turn_index: number; event_count: number; last_event_seq: number
    source_bytes: number | null; projection_bytes: number
  }>
  const readSource = db.prepare('SELECT restoration_source_json FROM turn_viewport_projections WHERE turn_id = ?')
  const readProjection = db.prepare('SELECT projection_json FROM turn_viewport_projections WHERE turn_id = ?')
  const readSourceChars = db.prepare('SELECT length(restoration_source_json) AS chars FROM turn_viewport_projections WHERE turn_id = ?')
  const readProjectionChars = db.prepare('SELECT length(projection_json) AS chars FROM turn_viewport_projections WHERE turn_id = ?')
  const saveSource = db.prepare('UPDATE turn_viewport_projections SET restoration_source_json = ? WHERE turn_id = ?')
  // octet_length() is answered from the record header, while length() decodes
  // the whole value. UTF-8 bytes bound characters from above, so the exact
  // character count is read only when the byte count alone cannot admit a row.
  const charsWithin = (bytes: number, limit: number, readChars: () => number) =>
    bytes <= limit || readChars() <= limit
  let legacyBudget = 4_000_000
  let sourceBudget = 512_000
  for (const row of candidates) {
    const sourceChars = () => (readSourceChars.get(row.id) as { chars: number }).chars
    const projectionChars = () => (readProjectionChars.get(row.id) as { chars: number }).chars
    if (row.source_bytes !== null && !charsWithin(row.source_bytes, CHAT_TURN_RESTORATION_SOURCE_MAX_CHARS, sourceChars)) continue
    let json: string | null = null
    if (row.source_bytes !== null) {
      if (!charsWithin(row.source_bytes, sourceBudget, sourceChars)) continue
      json = (readSource.get(row.id) as { restoration_source_json: string }).restoration_source_json
    } else if (charsWithin(row.projection_bytes, legacyBudget, projectionChars)) {
      const projectionJson = (readProjection.get(row.id) as { projection_json: string }).projection_json
      legacyBudget -= projectionJson.length
      json = restorationSourceJsonFromProjection(projectionJson)
      // Cache an unavailable source too; do not repeatedly parse oversized legacy turns.
      saveSource.run(json ?? 'null', row.id)
    }
    if (!json || json.length > sourceBudget) continue
    sourceBudget -= json.length
    try {
      let source: unknown = JSON.parse(json)
      if (!isChatTurnRestorationSource(source)) continue
      if (source.finalAssistantBlocks.length === 0
        && typeof (source as { assistantTextHash?: unknown }).assistantTextHash !== 'string'
        && charsWithin(row.projection_bytes, legacyBudget, projectionChars)) {
        const projectionJson = (readProjection.get(row.id) as { projection_json: string }).projection_json
        legacyBudget -= projectionJson.length
        const refreshed = restorationSourceJsonFromProjection(projectionJson)
        if (refreshed && refreshed.length <= sourceBudget) {
          sourceBudget -= refreshed.length
          saveSource.run(refreshed, row.id)
          source = JSON.parse(refreshed)
        }
      }
      if (!isChatTurnRestorationSource(source)) continue
      const { assistantTextHash, ...renderSource } = source as ChatTurnRenderSource & { assistantTextHash?: string }
      layouts.set(row.active_turn_index, {
        turnId: row.id, revision: `${row.id}:${row.event_count}:${row.last_event_seq}:1`, source: renderSource,
        ...(typeof assistantTextHash === 'string' && /^[a-f0-9]{64}$/.test(assistantTextHash) ? { assistantTextHash } : {}),
      })
    } catch {
      // The canonical journal remains the fallback for malformed derived data.
    }
  }
  return layouts
}
