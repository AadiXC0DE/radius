import { createHash, randomUUID } from 'node:crypto'

import type {
  SqliteDatabaseLike,
} from '../persistence/sqlite-database.ts'
import {
  SOL_MEMORY_DEFAULT_RETRY_REMAINING,
  SOL_MEMORY_MAX_UNUSED_DAYS,
  SOL_MEMORY_STAGE_ONE_LEASE_SECONDS,
  SOL_MEMORY_STAGE_ONE_RETRY_DELAY_SECONDS,
  SOL_MEMORY_STAGE_TWO_LEASE_SECONDS,
  SOL_MEMORY_STAGE_TWO_RETRY_DELAY_SECONDS,
} from './memory-config.ts'

const JOB_KIND_MEMORY_STAGE1 = 'memory_stage1'
const JOB_KIND_MEMORY_CONSOLIDATE_GLOBAL = 'memory_consolidate_global'
const MEMORY_CONSOLIDATION_JOB_KEY = 'global'

export interface MemoryThreadRecord {
  threadId: string
  scopeHash: string
  sessionHash: string
  scopeId: string
  sessionId: string
  persistenceRootPath: string
  updatedAtMs: number
  createdAtMs: number
}

export interface MemoryStage1Output {
  threadId: string
  scopeHash: string
  sessionHash: string
  scopeId: string
  sessionId: string
  persistenceRootPath: string
  rolloutPath: string
  sourceUpdatedAt: number
  rawMemory: string
  rolloutSummary: string
  rolloutSlug?: string | null
  cwd: string
  gitBranch?: string | null
  generatedAt: number
}

export interface Stage1JobClaim {
  thread: MemoryThreadRecord
  ownershipToken: string
}

export type Phase2Claim =
  | { status: 'claimed'; ownershipToken: string; inputWatermark: number }
  | { status: 'skipped_retry_unavailable' }
  | { status: 'skipped_running' }

export interface Stage1StartupClaimParams {
  currentThreadId?: string | null
  scanLimit: number
  maxClaimed: number
  maxAgeDays: number
  minIdleHours: number
  leaseSeconds: number
}

export interface Stage1SuccessInput {
  thread: MemoryThreadRecord
  ownershipToken: string
  rolloutPath: string
  rawMemory: string
  rolloutSummary: string
  rolloutSlug?: string | null
  cwd: string
  gitBranch?: string | null
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000)
}

function toSeconds(ms: number): number {
  return Math.floor(ms / 1000)
}

function boolRowsAffected(result: unknown): boolean {
  return Boolean(
    result &&
      typeof result === 'object' &&
      'changes' in result &&
      typeof (result as { changes?: unknown }).changes === 'number' &&
      (result as { changes: number }).changes > 0,
  )
}

function rowsAffected(result: unknown): number {
  return result &&
    typeof result === 'object' &&
    'changes' in result &&
    typeof (result as { changes?: unknown }).changes === 'number'
    ? (result as { changes: number }).changes
    : 0
}

function runImmediateTransaction<T>(db: SqliteDatabaseLike, task: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = task()
    db.exec('COMMIT')
    return result
  } catch (error) {
    try {
      db.exec('ROLLBACK')
    } catch {
      // Preserve the original transaction error.
    }
    throw error
  }
}

function hasColumn(db: SqliteDatabaseLike, table: string, column: string): boolean {
  return db.prepare(`PRAGMA table_info(${table})`).all()
    .some((row) => typeof (row as { name?: unknown }).name === 'string' && (row as { name: string }).name === column)
}

export function memoryThreadId(scopeHash: string, sessionHash: string): string {
  return `${scopeHash}:${sessionHash}`
}

function chatHistoryHashPart(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 24)
}

export function memoryThreadIdForChatIdentity(input: {
  scopeId: string
  sessionId: string
  persistenceRootPath?: string | null
}): string {
  const persistenceRootPath = input.persistenceRootPath?.trim() || input.scopeId
  return memoryThreadId(
    chatHistoryHashPart(persistenceRootPath),
    chatHistoryHashPart(input.sessionId),
  )
}

export function ensureSolMemorySchema(db: SqliteDatabaseLike): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS memory_stage1_outputs (
      thread_id TEXT PRIMARY KEY,
      scope_hash TEXT NOT NULL,
      session_hash TEXT NOT NULL,
      scope_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      persistence_root_path TEXT NOT NULL,
      rollout_path TEXT NOT NULL,
      source_updated_at INTEGER NOT NULL,
      raw_memory TEXT NOT NULL,
      rollout_summary TEXT NOT NULL,
      rollout_slug TEXT,
      cwd TEXT NOT NULL,
      git_branch TEXT,
      generated_at INTEGER NOT NULL,
      usage_count INTEGER,
      last_usage INTEGER,
      selected_for_phase2 INTEGER NOT NULL DEFAULT 0,
      selected_for_phase2_source_updated_at INTEGER,
      FOREIGN KEY (scope_hash, session_hash)
        REFERENCES chat_sessions(scope_hash, session_hash)
        ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_memory_stage1_outputs_source_updated_at
      ON memory_stage1_outputs(source_updated_at DESC, thread_id DESC);
    CREATE INDEX IF NOT EXISTS idx_memory_stage1_outputs_usage
      ON memory_stage1_outputs(usage_count DESC, last_usage DESC, source_updated_at DESC);

    CREATE TABLE IF NOT EXISTS memory_jobs (
      kind TEXT NOT NULL,
      job_key TEXT NOT NULL,
      status TEXT NOT NULL,
      worker_id TEXT,
      ownership_token TEXT,
      started_at INTEGER,
      finished_at INTEGER,
      lease_until INTEGER,
      retry_at INTEGER,
      retry_remaining INTEGER NOT NULL,
      last_error TEXT,
      input_watermark INTEGER,
      last_success_watermark INTEGER,
      PRIMARY KEY (kind, job_key)
    );
    CREATE INDEX IF NOT EXISTS idx_memory_jobs_kind_status_retry_lease
      ON memory_jobs(kind, status, retry_at, lease_until);
  `)

  if (!hasColumn(db, 'chat_sessions', 'memory_mode')) {
    db.exec("ALTER TABLE chat_sessions ADD COLUMN memory_mode TEXT NOT NULL DEFAULT 'enabled'")
  }
}

function threadFromRow(row: Record<string, unknown>): MemoryThreadRecord {
  const scopeHash = String(row.scope_hash)
  const sessionHash = String(row.session_hash)
  return {
    threadId: memoryThreadId(scopeHash, sessionHash),
    scopeHash,
    sessionHash,
    scopeId: String(row.scope_id),
    sessionId: String(row.session_id),
    persistenceRootPath: String(row.persistence_root_path),
    updatedAtMs: Number(row.updated_at),
    createdAtMs: Number(row.created_at),
  }
}

function outputFromRow(row: Record<string, unknown>): MemoryStage1Output {
  return {
    threadId: String(row.thread_id),
    scopeHash: String(row.scope_hash),
    sessionHash: String(row.session_hash),
    scopeId: String(row.scope_id),
    sessionId: String(row.session_id),
    persistenceRootPath: String(row.persistence_root_path),
    rolloutPath: String(row.rollout_path),
    sourceUpdatedAt: Number(row.source_updated_at),
    rawMemory: String(row.raw_memory),
    rolloutSummary: String(row.rollout_summary),
    rolloutSlug: typeof row.rollout_slug === 'string' ? row.rollout_slug : null,
    cwd: String(row.cwd ?? ''),
    gitBranch: typeof row.git_branch === 'string' ? row.git_branch : null,
    generatedAt: Number(row.generated_at),
  }
}

export class SolMemoryStore {
  private readonly db: SqliteDatabaseLike

  constructor(db: SqliteDatabaseLike) {
    this.db = db
    ensureSolMemorySchema(db)
  }

  claimStage1JobsForStartup(params: Stage1StartupClaimParams): Stage1JobClaim[] {
    if (params.scanLimit <= 0 || params.maxClaimed <= 0) return []
    const now = Date.now()
    const maxAgeCutoffMs = now - Math.max(0, params.maxAgeDays) * 24 * 60 * 60 * 1000
    const idleCutoffMs = now - Math.max(0, params.minIdleHours) * 60 * 60 * 1000
    const rows = this.db.prepare(`
      SELECT
        s.scope_hash,
        s.session_hash,
        s.scope_id,
        s.session_id,
        s.persistence_root_path,
        s.updated_at,
        s.created_at
      FROM chat_sessions AS s
      LEFT JOIN memory_stage1_outputs AS so
        ON so.thread_id = s.scope_hash || ':' || s.session_hash
      LEFT JOIN memory_jobs AS jobs
        ON jobs.kind = ?
       AND jobs.job_key = s.scope_hash || ':' || s.session_hash
      WHERE s.memory_mode = 'enabled'
        AND (? IS NULL OR s.scope_hash || ':' || s.session_hash != ?)
        AND s.updated_at >= ?
        AND s.updated_at <= ?
        AND ((COALESCE(so.source_updated_at, -1) + 1) * 1000) <= s.updated_at
        AND ((COALESCE(jobs.last_success_watermark, -1) + 1) * 1000) <= s.updated_at
      ORDER BY s.updated_at DESC
      LIMIT ?
    `).all(
      JOB_KIND_MEMORY_STAGE1,
      params.currentThreadId ?? null,
      params.currentThreadId ?? null,
      maxAgeCutoffMs,
      idleCutoffMs,
      params.scanLimit,
    ) as Record<string, unknown>[]

    const claims: Stage1JobClaim[] = []
    for (const row of rows) {
      if (claims.length >= params.maxClaimed) break
      const thread = threadFromRow(row)
      const sourceUpdatedAt = toSeconds(thread.updatedAtMs)
      const claim = this.tryClaimStage1Job(
        thread.threadId,
        params.currentThreadId ?? 'sol-memory-startup',
        sourceUpdatedAt,
        params.leaseSeconds,
        params.maxClaimed,
      )
      if (claim.status === 'claimed') {
        claims.push({ thread, ownershipToken: claim.ownershipToken })
      }
    }
    return claims
  }

  tryClaimStage1Job(
    threadId: string,
    workerId: string,
    sourceUpdatedAt: number,
    leaseSeconds = SOL_MEMORY_STAGE_ONE_LEASE_SECONDS,
    maxRunningJobs = 1,
  ): { status: 'claimed'; ownershipToken: string } | { status: 'skipped' } {
    const now = nowSeconds()
    const leaseUntil = now + Math.max(0, leaseSeconds)
    const ownershipToken = randomUUID()
    return runImmediateTransaction(this.db, () => {
      const existingOutput = this.db.prepare(`
        SELECT source_updated_at FROM memory_stage1_outputs WHERE thread_id = ?
      `).get(threadId) as { source_updated_at?: number } | undefined
      if (existingOutput && Number(existingOutput.source_updated_at) >= sourceUpdatedAt) {
        return { status: 'skipped' as const }
      }

      const existingJob = this.db.prepare(`
        SELECT status, lease_until, retry_at, retry_remaining, input_watermark, last_success_watermark
        FROM memory_jobs
        WHERE kind = ? AND job_key = ?
      `).get(JOB_KIND_MEMORY_STAGE1, threadId) as Record<string, unknown> | undefined
      if (existingJob && Number(existingJob.last_success_watermark ?? -1) >= sourceUpdatedAt) {
        return { status: 'skipped' as const }
      }

      const runningCount = Number((this.db.prepare(`
        SELECT COUNT(*) AS count
        FROM memory_jobs
        WHERE kind = ?
          AND status = 'running'
          AND lease_until IS NOT NULL
          AND lease_until > ?
          AND job_key != ?
      `).get(JOB_KIND_MEMORY_STAGE1, now, threadId) as { count?: number }).count ?? 0)
      if (runningCount >= Math.max(1, maxRunningJobs)) {
        return { status: 'skipped' as const }
      }

      const sourceAdvanced = !existingJob ||
        sourceUpdatedAt > Number(existingJob.input_watermark ?? -1)
      if (existingJob) {
        const leaseUntilExisting = Number(existingJob.lease_until ?? 0)
        const retryAt = Number(existingJob.retry_at ?? 0)
        const retryRemaining = Number(existingJob.retry_remaining ?? 0)
        if (String(existingJob.status) === 'running' && leaseUntilExisting > now) {
          return { status: 'skipped' as const }
        }
        if (!sourceAdvanced && retryAt > now) {
          return { status: 'skipped' as const }
        }
        if (!sourceAdvanced && retryRemaining <= 0) {
          return { status: 'skipped' as const }
        }
      }

      this.db.prepare(`
        INSERT INTO memory_jobs (
          kind, job_key, status, worker_id, ownership_token, started_at,
          finished_at, lease_until, retry_at, retry_remaining, last_error,
          input_watermark, last_success_watermark
        )
        VALUES (?, ?, 'running', ?, ?, ?, NULL, ?, NULL, ?, NULL, ?, NULL)
        ON CONFLICT(kind, job_key) DO UPDATE SET
          status = 'running',
          worker_id = excluded.worker_id,
          ownership_token = excluded.ownership_token,
          started_at = excluded.started_at,
          finished_at = NULL,
          lease_until = excluded.lease_until,
          retry_at = NULL,
          retry_remaining = CASE
            WHEN excluded.input_watermark > COALESCE(memory_jobs.input_watermark, -1)
              THEN ?
            ELSE memory_jobs.retry_remaining
          END,
          last_error = NULL,
          input_watermark = excluded.input_watermark
      `).run(
        JOB_KIND_MEMORY_STAGE1,
        threadId,
        workerId,
        ownershipToken,
        now,
        leaseUntil,
        SOL_MEMORY_DEFAULT_RETRY_REMAINING,
        sourceUpdatedAt,
        SOL_MEMORY_DEFAULT_RETRY_REMAINING,
      )

      return { status: 'claimed' as const, ownershipToken }
    })
  }

  markStage1JobSucceeded(input: Stage1SuccessInput): boolean {
    const now = nowSeconds()
    return runImmediateTransaction(this.db, () => {
      const updated = this.db.prepare(`
        UPDATE memory_jobs
        SET status = 'done',
            finished_at = ?,
            lease_until = NULL,
            last_error = NULL,
            last_success_watermark = input_watermark
        WHERE kind = ? AND job_key = ?
          AND status = 'running' AND ownership_token = ?
      `).run(now, JOB_KIND_MEMORY_STAGE1, input.thread.threadId, input.ownershipToken)
      if (!boolRowsAffected(updated)) return false

      const sourceUpdatedAt = toSeconds(input.thread.updatedAtMs)
      this.db.prepare(`
        INSERT INTO memory_stage1_outputs (
          thread_id, scope_hash, session_hash, scope_id, session_id,
          persistence_root_path, rollout_path, source_updated_at, raw_memory,
          rollout_summary, rollout_slug, cwd, git_branch, generated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(thread_id) DO UPDATE SET
          scope_hash = excluded.scope_hash,
          session_hash = excluded.session_hash,
          scope_id = excluded.scope_id,
          session_id = excluded.session_id,
          persistence_root_path = excluded.persistence_root_path,
          rollout_path = excluded.rollout_path,
          source_updated_at = excluded.source_updated_at,
          raw_memory = excluded.raw_memory,
          rollout_summary = excluded.rollout_summary,
          rollout_slug = excluded.rollout_slug,
          cwd = excluded.cwd,
          git_branch = excluded.git_branch,
          generated_at = excluded.generated_at
        WHERE excluded.source_updated_at >= memory_stage1_outputs.source_updated_at
      `).run(
        input.thread.threadId,
        input.thread.scopeHash,
        input.thread.sessionHash,
        input.thread.scopeId,
        input.thread.sessionId,
        input.thread.persistenceRootPath,
        input.rolloutPath,
        sourceUpdatedAt,
        input.rawMemory,
        input.rolloutSummary,
        input.rolloutSlug ?? null,
        input.cwd,
        input.gitBranch ?? null,
        now,
      )

      this.enqueueGlobalConsolidation(sourceUpdatedAt)
      return true
    })
  }

  markStage1JobSucceededNoOutput(threadId: string, ownershipToken: string): boolean {
    const now = nowSeconds()
    return runImmediateTransaction(this.db, () => {
      const updated = this.db.prepare(`
        UPDATE memory_jobs
        SET status = 'done',
            finished_at = ?,
            lease_until = NULL,
            last_error = NULL,
            last_success_watermark = input_watermark
        WHERE kind = ? AND job_key = ?
          AND status = 'running' AND ownership_token = ?
      `).run(now, JOB_KIND_MEMORY_STAGE1, threadId, ownershipToken)
      if (!boolRowsAffected(updated)) return false

      const job = this.db.prepare(`
        SELECT input_watermark FROM memory_jobs
        WHERE kind = ? AND job_key = ? AND ownership_token = ?
      `).get(JOB_KIND_MEMORY_STAGE1, threadId, ownershipToken) as { input_watermark?: number } | undefined
      const deleted = this.db.prepare('DELETE FROM memory_stage1_outputs WHERE thread_id = ?')
        .run(threadId)
      if (rowsAffected(deleted) > 0) {
        this.enqueueGlobalConsolidation(Number(job?.input_watermark ?? 0))
      }
      return true
    })
  }

  markStage1JobFailed(
    threadId: string,
    ownershipToken: string,
    failureReason: string,
    retryDelaySeconds = SOL_MEMORY_STAGE_ONE_RETRY_DELAY_SECONDS,
  ): boolean {
    const now = nowSeconds()
    const retryAt = now + Math.max(0, retryDelaySeconds)
    return boolRowsAffected(this.db.prepare(`
      UPDATE memory_jobs
      SET status = 'error',
          finished_at = ?,
          lease_until = NULL,
          retry_at = ?,
          retry_remaining = max(retry_remaining - 1, 0),
          last_error = ?
      WHERE kind = ? AND job_key = ?
        AND status = 'running' AND ownership_token = ?
    `).run(now, retryAt, failureReason, JOB_KIND_MEMORY_STAGE1, threadId, ownershipToken))
  }

  pruneStage1OutputsForRetention(
    maxUnusedDays = SOL_MEMORY_MAX_UNUSED_DAYS,
    limit = 200,
  ): number {
    const cutoff = nowSeconds() - Math.max(0, maxUnusedDays) * 24 * 60 * 60
    const result = this.db.prepare(`
      DELETE FROM memory_stage1_outputs
      WHERE thread_id IN (
        SELECT thread_id FROM memory_stage1_outputs
        WHERE selected_for_phase2 = 0
          AND (
            (last_usage IS NOT NULL AND last_usage < ?)
            OR (last_usage IS NULL AND source_updated_at < ?)
          )
        ORDER BY COALESCE(last_usage, source_updated_at) ASC
        LIMIT ?
      )
    `).run(cutoff, cutoff, Math.max(0, limit))
    return rowsAffected(result)
  }

  getPhase2InputSelection(n: number, maxUnusedDays = SOL_MEMORY_MAX_UNUSED_DAYS): MemoryStage1Output[] {
    if (n <= 0) return []
    const cutoff = nowSeconds() - Math.max(0, maxUnusedDays) * 24 * 60 * 60
    const rows = this.db.prepare(`
      SELECT * FROM (
        SELECT so.*
        FROM memory_stage1_outputs AS so
        LEFT JOIN chat_sessions AS s
          ON s.scope_hash = so.scope_hash AND s.session_hash = so.session_hash
        WHERE COALESCE(s.memory_mode, 'enabled') = 'enabled'
          AND (length(trim(so.raw_memory)) > 0 OR length(trim(so.rollout_summary)) > 0)
          AND (
            (so.last_usage IS NOT NULL AND so.last_usage >= ?)
            OR (so.last_usage IS NULL AND so.source_updated_at >= ?)
          )
        ORDER BY
          COALESCE(so.usage_count, 0) DESC,
          COALESCE(so.last_usage, so.source_updated_at) DESC,
          so.source_updated_at DESC,
          so.thread_id DESC
        LIMIT ?
      ) AS selected
      ORDER BY selected.thread_id ASC
    `).all(cutoff, cutoff, n) as Record<string, unknown>[]
    return rows.map(outputFromRow)
  }

  recordStage1OutputUsage(threadIds: string[]): number {
    const unique = Array.from(new Set(threadIds.filter(Boolean)))
    if (unique.length === 0) return 0
    const now = nowSeconds()
    return runImmediateTransaction(this.db, () => {
      let updated = 0
      const stmt = this.db.prepare(`
        UPDATE memory_stage1_outputs
        SET usage_count = COALESCE(usage_count, 0) + 1,
            last_usage = ?
        WHERE thread_id = ?
      `)
      for (const threadId of unique) {
        updated += rowsAffected(stmt.run(now, threadId))
      }
      return updated
    })
  }

  loadThreadMessages(thread: Pick<MemoryThreadRecord, 'scopeHash' | 'sessionHash'>): Array<{
    ordinal: number
    role: string | null
    messageJson: string
  }> {
    return (this.db.prepare(`
      SELECT ordinal, role, message_json
      FROM chat_messages
      WHERE scope_hash = ? AND session_hash = ?
      ORDER BY ordinal ASC
    `).all(thread.scopeHash, thread.sessionHash) as Array<Record<string, unknown>>)
      .map((row) => ({
        ordinal: Number(row.ordinal),
        role: typeof row.role === 'string' ? row.role : null,
        messageJson: String(row.message_json),
      }))
  }

  enqueueGlobalConsolidation(inputWatermark: number): void {
    this.db.prepare(`
      INSERT INTO memory_jobs (
        kind, job_key, status, worker_id, ownership_token, started_at,
        finished_at, lease_until, retry_at, retry_remaining, last_error,
        input_watermark, last_success_watermark
      )
      VALUES (?, ?, 'pending', NULL, NULL, NULL, NULL, NULL, NULL, ?, NULL, ?, 0)
      ON CONFLICT(kind, job_key) DO UPDATE SET
        status = CASE
          WHEN memory_jobs.status = 'running' THEN 'running'
          ELSE 'pending'
        END,
        retry_at = CASE
          WHEN memory_jobs.status = 'running' THEN memory_jobs.retry_at
          ELSE NULL
        END,
        retry_remaining = max(memory_jobs.retry_remaining, excluded.retry_remaining),
        input_watermark = CASE
          WHEN excluded.input_watermark > COALESCE(memory_jobs.input_watermark, 0)
            THEN excluded.input_watermark
          ELSE COALESCE(memory_jobs.input_watermark, 0) + 1
        END
    `).run(
      JOB_KIND_MEMORY_CONSOLIDATE_GLOBAL,
      MEMORY_CONSOLIDATION_JOB_KEY,
      SOL_MEMORY_DEFAULT_RETRY_REMAINING,
      inputWatermark,
    )
  }

  tryClaimGlobalPhase2Job(
    workerId: string,
    leaseSeconds = SOL_MEMORY_STAGE_TWO_LEASE_SECONDS,
  ): Phase2Claim {
    const now = nowSeconds()
    const leaseUntil = now + Math.max(0, leaseSeconds)
    const ownershipToken = randomUUID()
    return runImmediateTransaction(this.db, () => {
      const existing = this.db.prepare(`
        SELECT status, lease_until, retry_at, input_watermark, finished_at, last_error
        FROM memory_jobs
        WHERE kind = ? AND job_key = ?
      `).get(JOB_KIND_MEMORY_CONSOLIDATE_GLOBAL, MEMORY_CONSOLIDATION_JOB_KEY) as Record<string, unknown> | undefined

      if (!existing) {
        this.db.prepare(`
          INSERT INTO memory_jobs (
            kind, job_key, status, worker_id, ownership_token, started_at,
            finished_at, lease_until, retry_at, retry_remaining, last_error,
            input_watermark, last_success_watermark
          )
          VALUES (?, ?, 'running', ?, ?, ?, NULL, ?, NULL, ?, NULL, 0, 0)
        `).run(
          JOB_KIND_MEMORY_CONSOLIDATE_GLOBAL,
          MEMORY_CONSOLIDATION_JOB_KEY,
          workerId,
          ownershipToken,
          now,
          leaseUntil,
          SOL_MEMORY_DEFAULT_RETRY_REMAINING,
        )
        return { status: 'claimed' as const, ownershipToken, inputWatermark: 0 }
      }

      if (Number(existing.retry_at ?? 0) > now) {
        return { status: 'skipped_retry_unavailable' as const }
      }
      if (String(existing.status) === 'running' && Number(existing.lease_until ?? 0) > now) {
        return { status: 'skipped_running' as const }
      }
      const updated = this.db.prepare(`
        UPDATE memory_jobs
        SET status = 'running',
            worker_id = ?,
            ownership_token = ?,
            started_at = ?,
            finished_at = NULL,
            lease_until = ?,
            retry_at = NULL,
            last_error = NULL
        WHERE kind = ? AND job_key = ?
          AND (status != 'running' OR lease_until IS NULL OR lease_until <= ?)
          AND (retry_at IS NULL OR retry_at <= ?)
      `).run(
        workerId,
        ownershipToken,
        now,
        leaseUntil,
        JOB_KIND_MEMORY_CONSOLIDATE_GLOBAL,
        MEMORY_CONSOLIDATION_JOB_KEY,
        now,
        now,
      )
      if (!boolRowsAffected(updated)) return { status: 'skipped_running' as const }
      return {
        status: 'claimed' as const,
        ownershipToken,
        inputWatermark: Number(existing.input_watermark ?? 0),
      }
    })
  }

  heartbeatGlobalPhase2Job(
    ownershipToken: string,
    leaseSeconds = SOL_MEMORY_STAGE_TWO_LEASE_SECONDS,
  ): boolean {
    const leaseUntil = nowSeconds() + Math.max(0, leaseSeconds)
    return boolRowsAffected(this.db.prepare(`
      UPDATE memory_jobs
      SET lease_until = ?
      WHERE kind = ? AND job_key = ?
        AND status = 'running' AND ownership_token = ?
    `).run(leaseUntil, JOB_KIND_MEMORY_CONSOLIDATE_GLOBAL, MEMORY_CONSOLIDATION_JOB_KEY, ownershipToken))
  }

  markGlobalPhase2JobSucceeded(
    ownershipToken: string,
    completedWatermark: number,
    selectedOutputs: MemoryStage1Output[],
  ): boolean {
    const now = nowSeconds()
    return runImmediateTransaction(this.db, () => {
      const updated = this.db.prepare(`
        UPDATE memory_jobs
        SET status = 'done',
            finished_at = ?,
            lease_until = NULL,
            last_error = NULL,
            last_success_watermark = max(COALESCE(last_success_watermark, 0), ?)
        WHERE kind = ? AND job_key = ?
          AND status = 'running' AND ownership_token = ?
      `).run(
        now,
        completedWatermark,
        JOB_KIND_MEMORY_CONSOLIDATE_GLOBAL,
        MEMORY_CONSOLIDATION_JOB_KEY,
        ownershipToken,
      )
      if (!boolRowsAffected(updated)) return false

      this.db.prepare(`
        UPDATE memory_stage1_outputs
        SET selected_for_phase2 = 0,
            selected_for_phase2_source_updated_at = NULL
        WHERE selected_for_phase2 != 0 OR selected_for_phase2_source_updated_at IS NOT NULL
      `).run()

      const mark = this.db.prepare(`
        UPDATE memory_stage1_outputs
        SET selected_for_phase2 = 1,
            selected_for_phase2_source_updated_at = ?
        WHERE thread_id = ? AND source_updated_at = ?
      `)
      for (const output of selectedOutputs) {
        mark.run(output.sourceUpdatedAt, output.threadId, output.sourceUpdatedAt)
      }
      return true
    })
  }

  markGlobalPhase2JobFailed(
    ownershipToken: string,
    failureReason: string,
    retryDelaySeconds = SOL_MEMORY_STAGE_TWO_RETRY_DELAY_SECONDS,
  ): boolean {
    const now = nowSeconds()
    const retryAt = now + Math.max(0, retryDelaySeconds)
    return boolRowsAffected(this.db.prepare(`
      UPDATE memory_jobs
      SET status = 'error',
          finished_at = ?,
          lease_until = NULL,
          retry_at = ?,
          retry_remaining = max(retry_remaining - 1, 0),
          last_error = ?
      WHERE kind = ? AND job_key = ?
        AND status = 'running' AND ownership_token = ?
    `).run(
      now,
      retryAt,
      failureReason,
      JOB_KIND_MEMORY_CONSOLIDATE_GLOBAL,
      MEMORY_CONSOLIDATION_JOB_KEY,
      ownershipToken,
    ))
  }
}
