import { createHash } from 'node:crypto'
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs'
import * as visualizationModule from '@inspector/chat-core/visualization'
import type { VisualizationIdentity, VisualizationSnapshot } from '@inspector/chat-core/visualization'
const { boundedVisualizationJson, normalizeVisualizationWidgetState, parseVisualizationReference,
  splitVisualizationMarkdown, VISUALIZATION_MAX_BYTES, VISUALIZATION_DESIGN_STATE_MAX_BYTES, VISUALIZATION_START } = (Reflect.get(visualizationModule, 'default') ?? visualizationModule) as typeof visualizationModule
import { ensureAgentChatSchema, type AgentChatDatabase } from './chat-sqlite.ts'
import type { VisualizationStateRequest } from '../../../shared/chat/visualization-contracts.ts'

interface ArtifactRow {
  id: string
  html: string
  widget_state: string | null
  design_state: string
}

function validateIdentity(identity: VisualizationIdentity): void {
  if (!identity || !parseVisualizationReference({ path: identity.path })
    || ![identity.conversationId, identity.sourceId].every(value => typeof value === 'string' && value.length > 0 && value.length <= 1024)) {
    throw new Error('Invalid visualization reference.')
  }
}

export function readVisualizationFragment(path: string): string {
  if (!parseVisualizationReference({ path }) || lstatSync(path).isSymbolicLink()) {
    throw new Error('A visualization must reference a regular HTML file, not a symbolic link.')
  }
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.size > VISUALIZATION_MAX_BYTES) throw new Error('Visualization files must be smaller than 1 MB.')
    const buffer = Buffer.alloc(VISUALIZATION_MAX_BYTES + 1)
    let size = 0
    while (size < buffer.length) {
      const count = readSync(fd, buffer, size, buffer.length - size, null)
      if (!count) break
      size += count
    }
    if (size > VISUALIZATION_MAX_BYTES) throw new Error('Visualization files must be smaller than 1 MB.')
    const html = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, size))
    if (!html.trim() || /<!doctype\b|<\/?(?:html|head|body)\b/i.test(html)) {
      throw new Error('A visualization must contain an HTML fragment, without document, head, or body tags.')
    }
    return html
  } finally { closeSync(fd) }
}

/** Immutable source snapshots and mutable, bounded state belong to a conversation/run. */
export class ChatVisualizationStore {
  constructor(private readonly db: AgentChatDatabase) { ensureAgentChatSchema(db) }

  private find(identity: VisualizationIdentity): ArtifactRow | undefined {
    return this.db.prepare(`SELECT id, html, widget_state, design_state FROM chat_visualizations
      WHERE conversation_id = ? AND source_id = ? AND path = ?`)
      .get(identity.conversationId, identity.sourceId, identity.path) as ArtifactRow | undefined
  }

  capture(identity: VisualizationIdentity, turnId: string | null = null): VisualizationSnapshot {
    validateIdentity(identity)
    let row = this.find(identity)
    if (!row) {
      const html = readVisualizationFragment(identity.path)
      const id = createHash('sha256').update(JSON.stringify(identity)).digest('hex')
      this.db.prepare(`INSERT OR IGNORE INTO chat_visualizations
        (id, conversation_id, source_id, path, turn_id, html, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(id, identity.conversationId, identity.sourceId, identity.path, turnId, html, Date.now())
      row = this.find(identity)
    }
    if (!row) throw new Error('The visualization could not be saved.')
    return this.snapshot(row)
  }

  captureMessage(conversationId: string, sourceId: string, text: string, turnId: string | null = null): void {
    if (!text.includes('\uE200visualize')) return
    for (const part of splitVisualizationMarkdown(text)) {
      if (part.kind !== 'visualization') continue
      try { this.capture({ conversationId, sourceId, path: part.reference.path }, turnId) }
      catch { /* Missing/invalid artifacts get a retryable error in the UI, never break turn persistence. */ }
    }
  }

  load(identity: VisualizationIdentity): VisualizationSnapshot {
    validateIdentity(identity)
    const row = this.find(identity)
    if (row) return this.snapshot(row)
    // Older durable replies did not persist metadata.runId. Recover their
    // snapshot via the exact request/turn, never by path alone or another chat.
    const legacyRequestId = identity.sourceId.startsWith('message-run-assistant-')
      ? identity.sourceId.slice('message-run-assistant-'.length) : null
    if (legacyRequestId) {
      const rows = this.db.prepare(`SELECT v.id, v.html, v.widget_state, v.design_state FROM chat_visualizations v
        JOIN turns ON turns.id = v.turn_id WHERE v.conversation_id = ? AND turns.conversation_id = ?
        AND turns.request_id = ? AND v.path = ? LIMIT 2`)
        .all(identity.conversationId, identity.conversationId, legacyRequestId, identity.path) as ArtifactRow[]
      if (rows.length === 1) return this.snapshot(rows[0])
      if (rows.length > 1) throw new Error('This historical visualization has multiple sources. Open the full turn to load its preview.')
    }
    // The renderer cannot turn this API into an arbitrary file reader. Only an
    // actual completed assistant message in this conversation can authorize a read.
    // Same 500-message window as before, but only payloads containing a
    // marker reach JSON.parse: JSON.stringify leaves its private-use
    // characters unescaped, so instr() is an exact superset filter.
    const events = this.db.prepare(`SELECT payload_json, turn_id, request_id FROM (
      SELECT events.payload_json, events.created_at, turns.id AS turn_id, turns.request_id FROM events
      JOIN turns ON turns.id = events.turn_id WHERE turns.conversation_id = ? AND events.kind = 'message.completed'
      AND (? IS NULL OR turns.request_id = ?)
      ORDER BY events.created_at DESC LIMIT 500
    ) WHERE instr(payload_json, ?) > 0 ORDER BY created_at DESC`)
      .all(identity.conversationId, legacyRequestId, legacyRequestId, VISUALIZATION_START) as Array<{ payload_json: string; turn_id: string; request_id: string }>
    for (const row of events) {
      const event = JSON.parse(row.payload_json)
      if (event.runId !== identity.sourceId && row.request_id !== legacyRequestId) continue
      if (typeof event.payload?.text === 'string' && splitVisualizationMarkdown(event.payload.text)
        .some(part => part.kind === 'visualization' && part.reference.path === identity.path)) {
        return this.capture({ ...identity, sourceId: event.runId }, row.turn_id)
      }
    }
    throw new Error('This visualization is not available yet. Wait for the response to finish, then retry.')
  }

  saveState(request: VisualizationStateRequest): void {
    if (!request || typeof request.conversationId !== 'string' || !/^[a-f0-9]{64}$/.test(request.artifactId)) {
      throw new Error('Invalid visualization state request.')
    }
    const row = this.db.prepare('SELECT id FROM chat_visualizations WHERE id = ? AND conversation_id = ?')
      .get(request.artifactId, request.conversationId)
    if (!row) throw new Error('This visualization does not belong to the conversation.')
    if (request.widgetState !== undefined) {
      this.db.prepare('UPDATE chat_visualizations SET widget_state = ? WHERE id = ?')
        .run(JSON.stringify(normalizeVisualizationWidgetState(request.widgetState)), request.artifactId)
    }
    if (request.designState !== undefined) {
      if (!request.designState || typeof request.designState !== 'object' || Array.isArray(request.designState)) {
        throw new Error('Design state must be an object.')
      }
      this.db.prepare('UPDATE chat_visualizations SET design_state = ? WHERE id = ?')
        .run(boundedVisualizationJson(request.designState, VISUALIZATION_DESIGN_STATE_MAX_BYTES), request.artifactId)
    }
  }

  private snapshot(row: ArtifactRow): VisualizationSnapshot {
    return { artifactId: row.id, html: row.html, widgetState: row.widget_state ? JSON.parse(row.widget_state) : null,
      designState: JSON.parse(row.design_state) }
  }
}
