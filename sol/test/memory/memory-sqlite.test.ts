import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ensureAgentChatSchema } from '../../src/main/lib/chat/chat-sqlite.ts'
import { openSqliteDatabase } from '../../src/main/lib/persistence/sqlite-database.ts'
import {
  memoryThreadId,
  SolMemoryStore,
  type MemoryStage1Output,
} from '../../src/main/lib/memory/memory-sqlite.ts'
import type { SqliteDatabaseLike } from '../../src/main/lib/persistence/sqlite-database.ts'

function getNodeSqliteSkipReason(): string | undefined {
  const req = createRequire(import.meta.url)
  try {
    req('node:sqlite')
    return undefined
  } catch {
    return 'node:sqlite is unavailable in this Node runtime; run under Electron or Node with sqlite support.'
  }
}

const nodeSqliteSkipReason = getNodeSqliteSkipReason()

function makeDb(): { db: SqliteDatabaseLike; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), 'sol-memory-sqlite-'))
  const db = openSqliteDatabase({ dbPath: join(dir, 'agent-chat.sqlite') })
  ensureAgentChatSchema(db)
  return { db, dir }
}

function cleanup(dir: string): void {
  rmSync(dir, { recursive: true, force: true })
}

function insertSession(
  db: SqliteDatabaseLike,
  input: {
    scopeHash: string
    sessionHash: string
    updatedAt: number
    memoryMode?: string
  },
): void {
  db.prepare(`
    INSERT INTO chat_sessions (
      scope_hash, session_hash, scope_id, session_id, persistence_root_path,
      updated_at, created_at, memory_mode
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    input.scopeHash,
    input.sessionHash,
    `scope-${input.scopeHash}`,
    `session-${input.sessionHash}`,
    `/tmp/${input.scopeHash}`,
    input.updatedAt,
    input.updatedAt - 1_000,
    input.memoryMode ?? 'enabled',
  )
}

function insertOutput(db: SqliteDatabaseLike, output: MemoryStage1Output & {
  usageCount?: number | null
  lastUsage?: number | null
}): void {
  db.prepare(`
    INSERT INTO memory_stage1_outputs (
      thread_id, scope_hash, session_hash, scope_id, session_id,
      persistence_root_path, rollout_path, source_updated_at, raw_memory,
      rollout_summary, rollout_slug, cwd, git_branch, generated_at,
      usage_count, last_usage
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    output.threadId,
    output.scopeHash,
    output.sessionHash,
    output.scopeId,
    output.sessionId,
    output.persistenceRootPath,
    output.rolloutPath,
    output.sourceUpdatedAt,
    output.rawMemory,
    output.rolloutSummary,
    output.rolloutSlug ?? null,
    output.cwd,
    output.gitBranch ?? null,
    output.generatedAt,
    output.usageCount ?? null,
    output.lastUsage ?? null,
  )
}

test('stage 1 startup claims only stale enabled sessions and leases duplicate work', {
  skip: nodeSqliteSkipReason,
}, () => {
  const { db, dir } = makeDb()
  try {
    const store = new SolMemoryStore(db)
    const now = Date.now()
    insertSession(db, { scopeHash: 'aa', sessionHash: '11', updatedAt: now - 7 * 60 * 60 * 1000 })
    insertSession(db, { scopeHash: 'bb', sessionHash: '22', updatedAt: now - 7 * 60 * 60 * 1000, memoryMode: 'disabled' })
    insertSession(db, { scopeHash: 'cc', sessionHash: '33', updatedAt: now - 30 * 60 * 1000 })

    const first = store.claimStage1JobsForStartup({
      scanLimit: 10,
      maxClaimed: 8,
      maxAgeDays: 10,
      minIdleHours: 6,
      leaseSeconds: 3_600,
    })
    assert.equal(first.length, 1)
    assert.equal(first[0].thread.threadId, memoryThreadId('aa', '11'))

    const duplicate = store.claimStage1JobsForStartup({
      scanLimit: 10,
      maxClaimed: 8,
      maxAgeDays: 10,
      minIdleHours: 6,
      leaseSeconds: 3_600,
    })
    assert.equal(duplicate.length, 0)

    db.prepare(`
      UPDATE memory_jobs
      SET lease_until = 0
      WHERE kind = 'memory_stage1' AND job_key = ?
    `).run(memoryThreadId('aa', '11'))

    const reclaimed = store.claimStage1JobsForStartup({
      scanLimit: 10,
      maxClaimed: 8,
      maxAgeDays: 10,
      minIdleHours: 6,
      leaseSeconds: 3_600,
    })
    assert.equal(reclaimed.length, 1)
    assert.notEqual(reclaimed[0].ownershipToken, first[0].ownershipToken)
  } finally {
    cleanup(dir)
  }
})

test('phase 2 selection ranks by usage but returns stable ascending thread order', {
  skip: nodeSqliteSkipReason,
}, () => {
  const { db, dir } = makeDb()
  try {
    const store = new SolMemoryStore(db)
    const nowSeconds = Math.floor(Date.now() / 1000)
    for (const [scopeHash, sessionHash] of [['zz', '99'], ['aa', '11'], ['mm', '55']] as const) {
      insertSession(db, {
        scopeHash,
        sessionHash,
        updatedAt: (nowSeconds - 1_000) * 1000,
      })
    }
    const base = {
      persistenceRootPath: '/tmp/project',
      rolloutPath: '/tmp/rollout.jsonl',
      rawMemory: 'Useful memory',
      rolloutSummary: 'Useful summary',
      rolloutSlug: 'summary',
      cwd: '/tmp/project',
      gitBranch: null,
      generatedAt: nowSeconds,
    }
    insertOutput(db, {
      ...base,
      threadId: memoryThreadId('zz', '99'),
      scopeHash: 'zz',
      sessionHash: '99',
      scopeId: 'scope-zz',
      sessionId: 'session-99',
      sourceUpdatedAt: nowSeconds - 10,
      usageCount: 10,
      lastUsage: nowSeconds - 5,
    })
    insertOutput(db, {
      ...base,
      threadId: memoryThreadId('aa', '11'),
      scopeHash: 'aa',
      sessionHash: '11',
      scopeId: 'scope-aa',
      sessionId: 'session-11',
      sourceUpdatedAt: nowSeconds - 20,
      usageCount: 9,
      lastUsage: nowSeconds - 1,
    })
    insertOutput(db, {
      ...base,
      threadId: memoryThreadId('mm', '55'),
      scopeHash: 'mm',
      sessionHash: '55',
      scopeId: 'scope-mm',
      sessionId: 'session-55',
      sourceUpdatedAt: nowSeconds - 30,
      usageCount: 1,
      lastUsage: nowSeconds - 1,
    })

    const selected = store.getPhase2InputSelection(2, 30)
    assert.deepEqual(selected.map((output) => output.threadId), [
      memoryThreadId('aa', '11'),
      memoryThreadId('zz', '99'),
    ])
  } finally {
    cleanup(dir)
  }
})

test('phase 2 success marks only the exact selected source snapshots', {
  skip: nodeSqliteSkipReason,
}, () => {
  const { db, dir } = makeDb()
  try {
    const store = new SolMemoryStore(db)
    const nowSeconds = Math.floor(Date.now() / 1000)
    for (const [scopeHash, sessionHash] of [['aa', '11'], ['bb', '22']] as const) {
      insertSession(db, {
        scopeHash,
        sessionHash,
        updatedAt: (nowSeconds - 1_000) * 1000,
      })
    }
    const output: MemoryStage1Output = {
      threadId: memoryThreadId('aa', '11'),
      scopeHash: 'aa',
      sessionHash: '11',
      scopeId: 'scope-aa',
      sessionId: 'session-11',
      persistenceRootPath: '/tmp/project',
      rolloutPath: '/tmp/rollout.jsonl',
      sourceUpdatedAt: nowSeconds - 1,
      rawMemory: 'Useful memory',
      rolloutSummary: 'Useful summary',
      rolloutSlug: 'summary',
      cwd: '/tmp/project',
      gitBranch: null,
      generatedAt: nowSeconds,
    }
    insertOutput(db, output)
    insertOutput(db, {
      ...output,
      threadId: memoryThreadId('bb', '22'),
      scopeHash: 'bb',
      sessionHash: '22',
      scopeId: 'scope-bb',
      sessionId: 'session-22',
      sourceUpdatedAt: nowSeconds - 2,
    })

    store.enqueueGlobalConsolidation(output.sourceUpdatedAt)
    const claim = store.tryClaimGlobalPhase2Job('test-worker')
    assert.equal(claim.status, 'claimed')
    if (claim.status !== 'claimed') return
    assert.equal(store.markGlobalPhase2JobSucceeded(claim.ownershipToken, output.sourceUpdatedAt, [output]), true)

    const rows = (db.prepare(`
      SELECT thread_id, selected_for_phase2, selected_for_phase2_source_updated_at
      FROM memory_stage1_outputs
      ORDER BY thread_id ASC
    `).all() as Array<{
      thread_id: string
      selected_for_phase2: number
      selected_for_phase2_source_updated_at: number | null
    }>).map((row) => ({ ...row }))
    assert.deepEqual(rows, [
      {
        thread_id: memoryThreadId('aa', '11'),
        selected_for_phase2: 1,
        selected_for_phase2_source_updated_at: output.sourceUpdatedAt,
      },
      {
        thread_id: memoryThreadId('bb', '22'),
        selected_for_phase2: 0,
        selected_for_phase2_source_updated_at: null,
      },
    ])
  } finally {
    cleanup(dir)
  }
})
