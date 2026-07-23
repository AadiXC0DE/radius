import path from 'node:path'

import type { CanonicalSolAgentEvent } from '@inspector/chat-core'
import type { BrowserShellChatEndPayload } from '@shared/chat/contracts'
import {
  ensureAgentChatSchema,
  openAgentChatDatabase,
  type AgentChatDatabase,
  type StatementLike,
} from './chat-sqlite.ts'
import { ChatBlobStore, type ChatBlobReadResult } from './chat-blob-store.ts'
import { extractEventImageBlobs } from './chat-event-blobs.ts'
import { solBrowserStatePath } from '../persistence/sol-browser-state.ts'

export type ChatTurnStatus = 'running' | 'completed' | 'failed' | 'cancelled'

export interface ChatTurnRecord {
  id: string
  conversationId: string
  requestId: string
  status: ChatTurnStatus
  model: string
  activeTurnIndex: number
  replaceFromTurnIndex?: number
  createdAt: number
  completedAt?: number
  error?: string
}

export interface ChatTurnHydrationRecord extends ChatTurnRecord {
  events: CanonicalSolAgentEvent[]
  end?: BrowserShellChatEndPayload
}

export interface ChatTurnFileChangeRecord {
  turnId: string
  seq: number
  eventId: string
  runId: string
  projectPath: string | null
  toolId: string | null
  path: string
  status: 'added' | 'modified' | 'deleted'
  additions: number
  deletions: number
  patch: string | null
  displayDiff: string | null
  firstChangedLine: number | null
  isBinary: boolean
  createdAt: number
}

export interface ChatTurnJournal {
  createTurn(record: ChatTurnRecord): void
  completeTurn(turnId: string, status: ChatTurnStatus, error?: string, completedAt?: number): void
  appendEvents(events: CanonicalSolAgentEvent[]): void
  flushTurn(turnId: string): void
  flushAll(): void
  getEventsAfter(turnId: string, afterSeq: number): CanonicalSolAgentEvent[]
  /**
   * Hydrate a conversation's turns. With `recentTurnLimit` only the most-recent
   * N turns' events are loaded (bounding renderer memory for long conversations);
   * earlier turns are fetched on demand when the user reveals them.
   */
  getConversationTurns(
    conversationId: string,
    options?: { recentTurnLimit?: number },
  ): ChatTurnHydrationRecord[]
  /** Total turn count for a conversation (for "N earlier turns" affordances). */
  countConversationTurns(conversationId: string): number
  getTurnConversationId(turnId: string): string | null
  getEndPayload(turnId: string): BrowserShellChatEndPayload | undefined
  getFileChangesForTurn(turnId: string, projectPath?: string | null): ChatTurnFileChangeRecord[]
  /** Resolve an image blob reference (extracted at storage time) to bytes. */
  readBlob(refId: string): ChatBlobReadResult | null
  /**
   * File-back large inline image bytes to the blob store, returning a ref'd copy
   * of the event (idempotent — no-op if the images are already refs). Called at
   * the live fan-out so the renderer stream and journal share one extraction.
   */
  fileBackEventImages(event: CanonicalSolAgentEvent): CanonicalSolAgentEvent
}

const JOURNAL_FLUSH_DELAY_MS = 8
const JOURNAL_MAX_BATCH_SIZE = 64
const JOURNAL_MAX_DEPTH = 12
const JOURNAL_MAX_OBJECT_KEYS = 200
const JOURNAL_MAX_ARRAY_ITEMS = 500
const JOURNAL_MAX_STRING_CHARS = 200_000
const JOURNAL_MAX_EVENT_JSON_CHARS = 1_000_000

const FULL_FILE_CONTENT_KEYS = new Set([
  'beforeFullFileContent',
  'afterFullFileContent',
])
const DIFF_CONTENT_KEYS = new Set(['diff', 'diffString', 'patch'])

type JournalJson =
  | string
  | number
  | boolean
  | null
  | JournalJson[]
  | { [key: string]: JournalJson }

interface JournalSanitizeState {
  seen: WeakSet<object>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function truncateJournalString(value: string): string {
  if (value.length <= JOURNAL_MAX_STRING_CHARS) return value
  return `${value.slice(0, JOURNAL_MAX_STRING_CHARS)}\n... truncated ${value.length - JOURNAL_MAX_STRING_CHARS} chars for chat journal ...`
}

function hasDiffContent(value: Record<string, unknown>, seen = new WeakSet<object>(), depth = 0): boolean {
  if (depth >= JOURNAL_MAX_DEPTH || seen.has(value)) return false
  seen.add(value)
  for (const key of DIFF_CONTENT_KEYS) {
    if (typeof value[key] === 'string' && value[key].length > 0) return true
  }
  const details = value.details
  if (isRecord(details)) return hasDiffContent(details, seen, depth + 1)
  return false
}

function omittedJournalContent(value: unknown): JournalJson {
  return {
    omitted: true,
    reason: 'full file content omitted from chat journal because a diff is available',
    ...(typeof value === 'string' ? { originalLength: value.length } : {}),
  }
}

function sanitizeJournalValue(value: unknown, state: JournalSanitizeState, depth = 0): JournalJson | undefined {
  if (value === null) return null
  if (typeof value === 'string') return truncateJournalString(value)
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'boolean') return value
  if (typeof value === 'bigint') return value.toString()
  if (typeof value === 'undefined' || typeof value === 'function' || typeof value === 'symbol') return undefined

  if (depth >= JOURNAL_MAX_DEPTH) return '[truncated: max journal depth reached]'

  if (Array.isArray(value)) {
    if (state.seen.has(value)) return '[Circular]'
    state.seen.add(value)
    const output: JournalJson[] = []
    const limit = Math.min(value.length, JOURNAL_MAX_ARRAY_ITEMS)
    for (let index = 0; index < limit; index++) {
      output.push(sanitizeJournalValue(value[index], state, depth + 1) ?? null)
    }
    if (value.length > limit) {
      output.push(`[truncated: ${value.length - limit} array items omitted from chat journal]`)
    }
    state.seen.delete(value)
    return output
  }

  if (!isRecord(value)) return String(value)
  if (state.seen.has(value)) return '[Circular]'
  state.seen.add(value)

  const output: Record<string, JournalJson> = {}
  const entries = Object.entries(value)
  const hasDiff = hasDiffContent(value)
  const limit = Math.min(entries.length, JOURNAL_MAX_OBJECT_KEYS)
  for (let index = 0; index < limit; index++) {
    const [key, current] = entries[index]
    if (key === 'raw') continue
    if (hasDiff && FULL_FILE_CONTENT_KEYS.has(key)) {
      output[key] = omittedJournalContent(current)
      continue
    }
    const sanitized = sanitizeJournalValue(current, state, depth + 1)
    if (sanitized !== undefined) output[key] = sanitized
  }
  if (entries.length > limit) {
    output.__journalTruncatedKeys = `${entries.length - limit} object keys omitted from chat journal`
  }

  state.seen.delete(value)
  return output
}

function sqliteText(value: unknown, fallback: string): string {
  if (typeof value === 'string' && value.length > 0) return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  return fallback
}

function sqliteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function journalPayload(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) return {}
  const sanitized = sanitizeJournalValue(value, { seen: new WeakSet<object>() })
  return isRecord(sanitized) ? sanitized : {}
}

function normalizeProjectPathForFileChange(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const normalized = value.trim()
  return normalized.length > 0 ? normalized : null
}

function normalizeFileChangePath(value: unknown, projectPath?: unknown): string | null {
  if (typeof value !== 'string') return null
  let normalized = value.trim().replace(/\\/g, '/')
  const normalizedProjectPath = typeof projectPath === 'string'
    ? projectPath.trim().replace(/\\/g, '/').replace(/\/+$/, '')
    : ''
  if (normalizedProjectPath && (normalized === normalizedProjectPath || normalized.startsWith(`${normalizedProjectPath}/`))) {
    normalized = normalized.slice(normalizedProjectPath.length)
  }
  normalized = normalized.replace(/^\/+/, '')
  if (!normalized || normalized === '.' || normalized === '..' || normalized.startsWith('../')) return null
  return normalized
}

function normalizeFileChangeStatus(
  value: unknown,
  payload: Record<string, unknown> = {},
): ChatTurnFileChangeRecord['status'] {
  if (value === 'add' || value === 'added' || value === 'new') return 'added'
  if (value === 'delete' || value === 'deleted' || value === 'remove' || value === 'removed') return 'deleted'
  if (payload.newFile === true) return 'added'
  if (payload.beforeFullFileContent === '' && typeof payload.afterFullFileContent === 'string') return 'added'
  if (typeof payload.beforeFullFileContent === 'string' && typeof payload.afterFullFileContent !== 'string') return 'deleted'
  if (typeof payload.afterFullFileContent === 'string' && typeof payload.beforeFullFileContent !== 'string') return 'added'
  return 'modified'
}

interface JournalFileChangePayload {
  path: string
  status: ChatTurnFileChangeRecord['status']
  additions: number
  deletions: number
  patch: string | null
  displayDiff: string | null
  firstChangedLine: number | null
  isBinary: boolean
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function recordValue(value: unknown): Record<string, unknown> | undefined {
  return isRecord(value) ? value : undefined
}

function toolSuccessPayload(result: unknown): Record<string, unknown> | undefined {
  const resultRecord = recordValue(result)
  if (!resultRecord) return undefined
  return recordValue(resultRecord.success) ?? resultRecord
}

function mergeToolDetails(payload: Record<string, unknown>): Record<string, unknown> {
  const details = recordValue(payload.details)
  return details ? { ...payload, ...details } : payload
}

function normalizePatchHeaderPath(value: string | undefined): string | null {
  if (!value) return null
  let label = value.trim().split('\t')[0]?.trim() ?? ''
  if ((label.startsWith('"') && label.endsWith('"')) || (label.startsWith("'") && label.endsWith("'"))) {
    label = label.slice(1, -1)
  }
  if (label === '/dev/null') return null
  if (label.startsWith('a/') || label.startsWith('b/')) label = label.slice(2)
  return normalizeFileChangePath(label)
}

function inferPathFromPatch(patch: string): string | null {
  let oldPath: string | null = null
  let newPath: string | null = null
  for (const line of patch.split('\n')) {
    if (line.startsWith('diff --git ')) {
      const parts = line.slice('diff --git '.length).trim().split(/\s+/)
      oldPath ??= normalizePatchHeaderPath(parts[0])
      newPath ??= normalizePatchHeaderPath(parts[1])
      continue
    }
    if (line.startsWith('--- ')) oldPath ??= normalizePatchHeaderPath(line.slice(4))
    if (line.startsWith('+++ ')) newPath ??= normalizePatchHeaderPath(line.slice(4))
    if (oldPath && newPath) break
  }
  return newPath ?? oldPath
}

function textFromContent(value: unknown): string {
  if (typeof value === 'string') return value
  if (!Array.isArray(value)) return ''
  return value
    .map((item) => {
      const record = recordValue(item)
      return typeof record?.text === 'string' ? record.text : ''
    })
    .filter(Boolean)
    .join('\n')
}

function inferPathFromToolText(text: string): string | null {
  const candidates = text.match(/\b(?:in|to|from)\s+([A-Za-z0-9_./@+-]+\/[A-Za-z0-9_./@+-]+)(?=[\s.)]|$)/g) ?? []
  for (let index = candidates.length - 1; index >= 0; index--) {
    const candidate = candidates[index].replace(/^(?:in|to|from)\s+/, '').replace(/[.)]+$/, '')
    const path = normalizeFileChangePath(candidate)
    if (path) return path
  }
  return null
}

function countPatchLines(patch: string | null, prefix: '+' | '-'): number {
  if (!patch) return 0
  let count = 0
  for (const line of patch.split('\n')) {
    if (!line || line.startsWith('+++') || line.startsWith('---') || line.startsWith('@@')) continue
    if (line.startsWith(prefix)) count += 1
  }
  return count
}

function splitPatchContentLines(content: string): string[] {
  if (!content) return []
  const withoutFinalNewline = content.endsWith('\n') ? content.slice(0, -1) : content
  return withoutFinalNewline.split('\n')
}

function patchPathLabel(path: string, prefix: 'a' | 'b'): string {
  return `${prefix}/${path.replace(/\t/g, ' ')}`
}

function createFullFilePatch(path: string, kind: 'add' | 'delete', content: string): string {
  const lines = splitPatchContentLines(content)
  const oldPath = kind === 'add' ? '/dev/null' : patchPathLabel(path, 'a')
  const newPath = kind === 'delete' ? '/dev/null' : patchPathLabel(path, 'b')
  const oldRange = kind === 'add' ? '0,0' : `1,${lines.length}`
  const newRange = kind === 'delete' ? '0,0' : `1,${lines.length}`
  const bodyPrefix = kind === 'add' ? '+' : '-'
  const header = [
    `diff --git ${patchPathLabel(path, 'a')} ${patchPathLabel(path, 'b')}`,
    kind === 'add' ? 'new file mode 100644' : 'deleted file mode 100644',
    `--- ${oldPath}`,
    `+++ ${newPath}`,
  ]
  const hunk = lines.length > 0
    ? [
        `@@ -${oldRange} +${newRange} @@`,
        ...lines.map((line) => `${bodyPrefix}${line}`),
      ]
    : []
  return [...header, ...hunk, ''].join('\n')
}

function journalFileChangeFromPayload(
  payload: Record<string, unknown>,
  projectPath?: unknown,
): JournalFileChangePayload | null {
  const mergedPayload = mergeToolDetails(payload)
  let patch = stringValue(mergedPayload.patch)
    || stringValue(mergedPayload.diffString)
    || (/^--- |^@@ |^diff --git /m.test(stringValue(mergedPayload.diff)) ? stringValue(mergedPayload.diff) : '')
  const displayDiff = stringValue(mergedPayload.displayDiff)
    || stringValue(mergedPayload.diff)
    || stringValue(mergedPayload.diffString)
  const path = normalizeFileChangePath(
    stringValue(mergedPayload.path ?? mergedPayload.file_path ?? mergedPayload.filePath),
    projectPath,
  )
    ?? (patch ? inferPathFromPatch(patch) : null)
    ?? inferPathFromToolText(stringValue(mergedPayload.text) || textFromContent(mergedPayload.content))
  if (!path) return null
  const status = normalizeFileChangeStatus(mergedPayload.kind ?? mergedPayload.status, mergedPayload)
  if (!patch && status === 'added' && typeof mergedPayload.afterFullFileContent === 'string') {
    patch = createFullFilePatch(path, 'add', mergedPayload.afterFullFileContent)
  } else if (!patch && status === 'deleted' && typeof mergedPayload.beforeFullFileContent === 'string') {
    patch = createFullFilePatch(path, 'delete', mergedPayload.beforeFullFileContent)
  }
  const additions = sqliteNumber(mergedPayload.linesAdded ?? mergedPayload.additions, countPatchLines(patch || null, '+'))
  const deletions = sqliteNumber(mergedPayload.linesRemoved ?? mergedPayload.deletions, countPatchLines(patch || null, '-'))
  return {
    path,
    status,
    additions,
    deletions,
    patch: patch || null,
    displayDiff: displayDiff && displayDiff !== patch ? displayDiff : null,
    firstChangedLine: typeof mergedPayload.firstChangedLine === 'number' && Number.isFinite(mergedPayload.firstChangedLine)
      ? mergedPayload.firstChangedLine
      : null,
    isBinary: mergedPayload.isBinary === true,
  }
}

function isFileEditToolEvent(event: CanonicalSolAgentEvent): boolean {
  const tool = recordValue(event.payload.tool)
  const kind = event.payload.kind ?? tool?.kind
  if (kind === 'edit' || kind === 'write') return true
  const haystack = `${stringValue(event.payload.toolName)} ${stringValue(event.payload.label)}`.toLowerCase()
  return haystack.includes('applypatch')
    || haystack.includes('apply_patch')
    || /\b(edit|write|patch)\b/.test(haystack)
}

function extractJournalFileChanges(event: CanonicalSolAgentEvent): JournalFileChangePayload[] {
  if (event.kind === 'file.patch.updated') {
    const file = recordValue(event.payload.file) ?? event.payload
    const change = journalFileChangeFromPayload(file, event.payload.projectPath)
    return change ? [change] : []
  }
  if (event.kind !== 'tool.completed' || event.status === 'cancelled' || event.status === 'failed' || !isFileEditToolEvent(event)) {
    return []
  }
  const success = toolSuccessPayload(event.payload.result)
  if (!success) return []
  const args = recordValue(event.payload.args) ?? {}
  const files = Array.isArray(success.files)
    ? success.files.map(recordValue).filter((file): file is Record<string, unknown> => Boolean(file))
    : [{ ...args, ...success, text: event.payload.text }]
  return files
    .map((file) => journalFileChangeFromPayload(file, event.payload.projectPath))
    .filter((file): file is JournalFileChangePayload => file !== null)
}

function minimalJournalEvent(event: CanonicalSolAgentEvent, reason: string): CanonicalSolAgentEvent {
  const turnId = sqliteText(event.turnId, 'unknown-turn')
  const seq = sqliteNumber(event.seq, 0)
  return {
    protocol: 'sol.agent.event',
    version: 1,
    eventId: sqliteText(event.eventId, `${turnId}:${seq}`),
    conversationId: sqliteText(event.conversationId, 'unknown-conversation'),
    turnId,
    seq,
    createdAt: sqliteNumber(event.createdAt, Date.now()),
    kind: 'system.notice',
    status: 'failed',
    source: sqliteText(event.source, 'pi') as CanonicalSolAgentEvent['source'],
    runId: sqliteText(event.runId, 'unknown-run'),
    payload: {
      level: 'warn',
      message: 'A streamed chat event was too large or malformed to persist verbatim.',
      originalKind: typeof event.kind === 'string' ? event.kind : 'unknown',
      reason,
    },
  }
}

function eventForJournal(event: CanonicalSolAgentEvent): CanonicalSolAgentEvent {
  const turnId = sqliteText(event.turnId, 'unknown-turn')
  const seq = sqliteNumber(event.seq, 0)
  const journalEvent: CanonicalSolAgentEvent = {
    protocol: 'sol.agent.event',
    version: 1,
    eventId: sqliteText(event.eventId, `${turnId}:${seq}`),
    conversationId: sqliteText(event.conversationId, 'unknown-conversation'),
    turnId,
    seq,
    ...(typeof event.parentId === 'string' && event.parentId.length > 0 ? { parentId: event.parentId } : {}),
    createdAt: sqliteNumber(event.createdAt, Date.now()),
    kind: typeof event.kind === 'string' ? event.kind : 'system.notice',
    ...(typeof event.status === 'string' ? { status: event.status } : {}),
    source: sqliteText(event.source, 'pi') as CanonicalSolAgentEvent['source'],
    runId: sqliteText(event.runId, 'unknown-run'),
    payload: journalPayload(event.payload),
  }

  const payloadJson = JSON.stringify(journalEvent)
  if (typeof payloadJson === 'string' && payloadJson.length <= JOURNAL_MAX_EVENT_JSON_CHARS) {
    return journalEvent
  }
  return minimalJournalEvent(event, `serialized event length exceeded ${JOURNAL_MAX_EVENT_JSON_CHARS} chars`)
}

function stringifyEventForJournal(event: CanonicalSolAgentEvent, sourceEvent = event): string {
  try {
    const payload = JSON.stringify(event)
    if (typeof payload === 'string' && payload.length <= JOURNAL_MAX_EVENT_JSON_CHARS) return payload
  } catch (error) {
    const fallback = minimalJournalEvent(sourceEvent, error instanceof Error ? error.message : String(error))
    return JSON.stringify(fallback)
  }
  return JSON.stringify(minimalJournalEvent(sourceEvent, 'JSON.stringify returned a non-string result'))
}

export class SqliteChatTurnJournal implements ChatTurnJournal {
  private readonly db: AgentChatDatabase
  private readonly insertTurn: StatementLike
  private readonly completeTurnStmt: StatementLike
  private readonly insertEvent: StatementLike
  private readonly insertFileChange: StatementLike
  private readonly selectEventsAfter: StatementLike
  private readonly selectTurnsByConversation: StatementLike
  private readonly selectEventsForTurn: StatementLike
  private readonly selectTurn: StatementLike
  private readonly selectTurnConversation: StatementLike
  private readonly deleteEventsForTurn: StatementLike
  private readonly deleteFileChangesForTurn: StatementLike
  private readonly deleteTurn: StatementLike
  private readonly selectFileChangesForTurn: StatementLike
  private readonly selectFileChangesForTurnAndProject: StatementLike
  private readonly appendTransaction: (events: CanonicalSolAgentEvent[]) => void
  private readonly rebuildFileChangesTransaction: (turnId: string, events: CanonicalSolAgentEvent[]) => void
  private readonly backfilledFileChangesTurnIds = new Set<string>()
  private readonly pendingEvents: CanonicalSolAgentEvent[] = []
  private flushTimer: NodeJS.Timeout | null = null
  private readonly blobStore: ChatBlobStore

  constructor(db: AgentChatDatabase, blobDir: string = solBrowserStatePath('chat-blobs')) {
    this.db = db
    this.blobStore = new ChatBlobStore(blobDir)
    ensureAgentChatSchema(this.db)

    this.insertTurn = this.db.prepare(`
      INSERT INTO turns (id, conversation_id, request_id, status, model, active_turn_index, created_at, completed_at, error)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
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
    this.insertFileChange = this.db.prepare(`
      INSERT OR REPLACE INTO turn_file_changes (
        turn_id,
        seq,
        event_id,
        run_id,
        project_path,
        tool_id,
        path,
        status,
        additions,
        deletions,
        patch,
        display_diff,
        first_changed_line,
        is_binary,
        created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    this.selectEventsAfter = this.db.prepare(`
      SELECT payload_json FROM events
      WHERE turn_id = ? AND seq > ?
      ORDER BY seq ASC
    `)
    this.selectTurnsByConversation = this.db.prepare(`
      SELECT id, conversation_id, request_id, status, model, active_turn_index, created_at, completed_at, error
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
    this.selectTurnConversation = this.db.prepare(`
      SELECT conversation_id FROM turns WHERE id = ?
    `)
    this.deleteEventsForTurn = this.db.prepare('DELETE FROM events WHERE turn_id = ?')
    this.deleteFileChangesForTurn = this.db.prepare('DELETE FROM turn_file_changes WHERE turn_id = ?')
    this.deleteTurn = this.db.prepare('DELETE FROM turns WHERE id = ?')
    this.selectFileChangesForTurn = this.db.prepare(`
      SELECT turn_id, seq, event_id, run_id, project_path, tool_id, path, status, additions, deletions, patch, display_diff, first_changed_line, is_binary, created_at
      FROM turn_file_changes
      WHERE turn_id = ?
      ORDER BY seq ASC, path ASC
    `)
    this.selectFileChangesForTurnAndProject = this.db.prepare(`
      SELECT turn_id, seq, event_id, run_id, project_path, tool_id, path, status, additions, deletions, patch, display_diff, first_changed_line, is_binary, created_at
      FROM turn_file_changes
      WHERE turn_id = ? AND (project_path = ? OR project_path IS NULL)
      ORDER BY seq ASC, path ASC
    `)
    const appendEvents = (events: CanonicalSolAgentEvent[]) => {
      for (const event of events) this.insertOneEvent(event)
    }
    this.appendTransaction = this.db.transaction(
      appendEvents as (...args: unknown[]) => void,
    ) as typeof appendEvents
    const rebuildFileChanges = (turnId: string, events: CanonicalSolAgentEvent[]) => {
      this.deleteFileChangesForTurn.run(turnId)
      for (const event of events) this.insertFileChangeEvent(event)
    }
    this.rebuildFileChangesTransaction = this.db.transaction(
      rebuildFileChanges as (...args: unknown[]) => void,
    ) as typeof rebuildFileChanges
  }

  createTurn(record: ChatTurnRecord): void {
    if (typeof record.replaceFromTurnIndex === 'number' && Number.isFinite(record.replaceFromTurnIndex)) {
      this.pruneConversationFromTurnIndex(record.conversationId, Math.max(0, Math.floor(record.replaceFromTurnIndex)))
    }
    this.insertTurn.run(
      record.id,
      record.conversationId,
      record.requestId,
      record.status,
      record.model,
      Math.max(0, Math.floor(record.activeTurnIndex)),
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

  countConversationTurns(conversationId: string): number {
    this.flushAll()
    const row = this.db
      .prepare('SELECT COUNT(*) AS count FROM turns WHERE conversation_id = ?')
      .get(conversationId) as { count?: number } | undefined
    return typeof row?.count === 'number' ? row.count : 0
  }

  getConversationTurns(
    conversationId: string,
    options: { recentTurnLimit?: number } = {},
  ): ChatTurnHydrationRecord[] {
    this.flushAll()
    let rows = this.selectTurnsByConversation.all(conversationId)
    const recentTurnLimit = options.recentTurnLimit
    // Rows are ordered oldest-first; keep only the most-recent N so we don't
    // load (and the renderer doesn't retain) every historical turn's events.
    if (typeof recentTurnLimit === 'number' && recentTurnLimit > 0 && rows.length > recentTurnLimit) {
      rows = rows.slice(rows.length - recentTurnLimit)
    }
    return rows
      .map((row) => {
        const record = row as {
          id: string
          conversation_id: string
          request_id: string
          status: ChatTurnStatus
          model: string
          active_turn_index?: number | null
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
          activeTurnIndex: record.active_turn_index ?? 0,
          createdAt: record.created_at,
          completedAt: record.completed_at ?? undefined,
          error: record.error ?? undefined,
          events,
        }
        if (typeof record.active_turn_index === 'number') {
          base.activeTurnIndex = record.active_turn_index
        }
        const end = this.getEndPayload(record.id)
        return end ? { ...base, end } : base
      })
  }

  getTurnConversationId(turnId: string): string | null {
    const row = this.selectTurnConversation.get(turnId) as { conversation_id?: string } | undefined
    const conversationId = row?.conversation_id
    return typeof conversationId === 'string' && conversationId.length > 0 ? conversationId : null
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

  getFileChangesForTurn(turnId: string, projectPath?: string | null): ChatTurnFileChangeRecord[] {
    this.flushAll()
    this.backfillFileChangesForTurn(turnId)
    const normalizedProjectPath = normalizeProjectPathForFileChange(projectPath)
    const candidateRows = normalizedProjectPath
      ? this.selectFileChangesForTurnAndProject.all(turnId, normalizedProjectPath)
      : this.selectFileChangesForTurn.all(turnId)
    const rows = normalizedProjectPath && candidateRows.some((row) =>
      (row as { project_path?: unknown }).project_path === normalizedProjectPath)
      ? candidateRows.filter((row) => (row as { project_path?: unknown }).project_path === normalizedProjectPath)
      : candidateRows
    return rows.map((row) => {
      const record = row as {
        turn_id: string
        seq: number
        event_id: string
        run_id: string
        project_path?: string | null
        tool_id?: string | null
        path: string
        status: string
        additions: number
        deletions: number
        patch?: string | null
        display_diff?: string | null
        first_changed_line?: number | null
        is_binary: number
        created_at: number
      }
      return {
        turnId: record.turn_id,
        seq: record.seq,
        eventId: record.event_id,
        runId: record.run_id,
        projectPath: record.project_path ?? null,
        toolId: record.tool_id ?? null,
        path: record.path,
        status: normalizeFileChangeStatus(record.status),
        additions: record.additions,
        deletions: record.deletions,
        patch: record.patch ?? null,
        displayDiff: record.display_diff ?? null,
        firstChangedLine: typeof record.first_changed_line === 'number' && Number.isFinite(record.first_changed_line)
          ? record.first_changed_line
          : null,
        isBinary: record.is_binary === 1,
        createdAt: record.created_at,
      }
    })
  }

  readBlob(refId: string): ChatBlobReadResult | null {
    return this.blobStore.read(refId)
  }

  /**
   * File-back large inline image bytes to the blob store, returning a copy of
   * the event with each image swapped for a small ref. Idempotent: an event
   * whose images are already refs (no inline base64 left) is returned
   * unchanged and nothing is re-stored. Exposed so the live fan-out
   * (chat-turn-service.persistAndBroadcast) can file-back ONCE before the event
   * reaches both the journal AND the renderer stream — previously this ran only
   * here, so the renderer received full base64 and the active conversation's
   * reducer held screenshots resident (a primary driver of the host-renderer
   * 4GB V8 heap OOM). Safe to call again at journal insert (no-op on refs).
   */
  fileBackEventImages(event: CanonicalSolAgentEvent): CanonicalSolAgentEvent {
    try {
      return extractEventImageBlobs(event, (input) => this.blobStore.store(input)).event
    } catch {
      return event
    }
  }

  private insertOneEvent(event: CanonicalSolAgentEvent): void {
    // File-back large image bytes to the blob store BEFORE journal sanitization,
    // so screenshots (a) stop bloating the sqlite payload, (b) survive reload
    // instead of being corrupted by the 200KB string truncation, and (c) come
    // back as small refs on hydrate so they never sit resident in the renderer.
    // Idempotent — at the live path this already ran in persistAndBroadcast.
    const storedEvent = this.fileBackEventImages(event)
    let journalEvent: CanonicalSolAgentEvent
    try {
      journalEvent = eventForJournal(storedEvent)
    } catch (error) {
      journalEvent = minimalJournalEvent(event, error instanceof Error ? error.message : String(error))
    }
    const payloadJson = stringifyEventForJournal(journalEvent, event)
    try {
      this.insertEvent.run(
        journalEvent.turnId,
        journalEvent.seq,
        journalEvent.eventId,
        journalEvent.kind,
        journalEvent.createdAt,
        payloadJson,
      )
      this.insertFileChangeEvent(event)
    } catch (error) {
      console.warn('[chat-turn-journal] failed to persist chat event:', error instanceof Error ? error.message : String(error), {
        turnId: journalEvent.turnId,
        seq: journalEvent.seq,
        eventId: journalEvent.eventId,
        kind: journalEvent.kind,
      })
    }
  }

  private insertFileChangeEvent(event: CanonicalSolAgentEvent): void {
    for (const file of extractJournalFileChanges(event)) {
      const path = normalizeFileChangePath(file.path)
      if (!path) continue

      this.insertFileChange.run(
        event.turnId,
        event.seq,
        event.eventId,
        event.runId,
        normalizeProjectPathForFileChange(event.payload.projectPath),
        normalizeProjectPathForFileChange(event.payload.toolId ?? event.parentId),
        path,
        file.status,
        file.additions,
        file.deletions,
        typeof file.patch === 'string' && file.patch.length > 0 ? file.patch : null,
        typeof file.displayDiff === 'string' && file.displayDiff.length > 0 ? file.displayDiff : null,
        typeof file.firstChangedLine === 'number' && Number.isFinite(file.firstChangedLine) ? file.firstChangedLine : null,
        file.isBinary ? 1 : 0,
        sqliteNumber(event.createdAt, Date.now()),
      )
    }
  }

  private backfillFileChangesForTurn(turnId: string): void {
    if (this.backfilledFileChangesTurnIds.has(turnId)) return
    const events = this.selectEventsForTurn
      .all(turnId)
      .map((eventRow) =>
        JSON.parse(String((eventRow as { payload_json: string }).payload_json)) as CanonicalSolAgentEvent,
      )
    this.rebuildFileChangesTransaction(turnId, events)
    this.backfilledFileChangesTurnIds.add(turnId)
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

  private pruneConversationFromTurnIndex(conversationId: string, replaceFromTurnIndex: number): void {
    this.flushAll()
    const rows = this.selectTurnsByConversation.all(conversationId) as Array<{
      id: string
      active_turn_index?: number | null
    }>
    for (const row of rows) {
      if (typeof row.active_turn_index !== 'number' || !Number.isFinite(row.active_turn_index)) {
        this.backfilledFileChangesTurnIds.delete(row.id)
        this.deleteEventsForTurn.run(row.id)
        this.deleteFileChangesForTurn.run(row.id)
        this.deleteTurn.run(row.id)
        this.blobStore.deleteTurn(row.id)
        continue
      }
      const turnIndex = row.active_turn_index
      if (turnIndex < replaceFromTurnIndex) continue
      this.backfilledFileChangesTurnIds.delete(row.id)
      this.deleteEventsForTurn.run(row.id)
      this.deleteFileChangesForTurn.run(row.id)
      this.deleteTurn.run(row.id)
      this.blobStore.deleteTurn(row.id)
    }
  }
}

export function openChatTurnJournal(
  options: { dbPath?: string; db?: AgentChatDatabase; blobDir?: string } = {},
): ChatTurnJournal {
  // Keep image blobs beside the database so a custom (e.g. test) db path gets an
  // isolated blob dir instead of writing into the shared Sol state directory.
  const blobDir = options.blobDir
    ?? (options.dbPath ? path.join(path.dirname(options.dbPath), 'chat-blobs') : solBrowserStatePath('chat-blobs'))
  return new SqliteChatTurnJournal(openAgentChatDatabase(options), blobDir)
}
