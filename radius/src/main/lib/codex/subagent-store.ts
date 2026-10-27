import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { CodexSubagentDetail, CodexSubagentsResponse } from '@inspector/chat-core'
import { radiusBrowserStatePath } from '../persistence/radius-browser-state.ts'

const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const captureName = /^[a-f0-9]{64}(?:-[a-f0-9]{64})?\.json$/
type StoredChild = { version: 1; ownerPid: number; conversationId: string; parentRequestId: string; detail: CodexSubagentDetail }
const fallbackReads = new Map<string, { expiresAt: number; detail: Promise<CodexSubagentDetail | undefined> }>()
const FALLBACK_CACHE_LIMIT = 16
const FALLBACK_CACHE_MS = 60_000

function writeAtomic(file: string, value: unknown): void {
  const temporary = `${file}.${randomUUID()}.tmp`
  try {
    writeFileSync(temporary, JSON.stringify(value), { mode: 0o600, flag: 'wx' })
    renameSync(temporary, file)
  } finally { rmSync(temporary, { force: true }) }
}

/** Separate from the parent event journal: child output never inflates its work log. */
export class CodexSubagentStore {
  constructor(private readonly root = radiusBrowserStatePath('codex-subagents')) {}
  private dir(conversationId: string) { return path.join(this.root, hash(conversationId)) }
  private invalidationDir(conversationId: string) { return path.join(this.root, '.invalidated', hash(conversationId)) }
  private fallbackKeyPrefix(conversationId: string) { return `${this.root}\0${conversationId}\0` }
  private invalidationVersion(conversationId: string): string {
    try { return readdirSync(this.invalidationDir(conversationId)).sort().join(',') } catch { return '' }
  }
  private isChildRemoved(conversationId: string, threadId: string): boolean {
    return existsSync(path.join(this.invalidationDir(conversationId), `child-${hash(threadId)}`))
  }
  private isDeleted(conversationId: string, parentRequestId?: string): boolean {
    const dir = this.invalidationDir(conversationId)
    return existsSync(path.join(dir, 'conversation')) || !!parentRequestId && existsSync(path.join(dir, hash(parentRequestId)))
  }

  private invalidate(conversationId: string, names: string[]): void {
    const dir = this.invalidationDir(conversationId)
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    // Empty markers contain no transcript data. They also reach writers in
    // external workers, including ones still awaiting their first history read.
    for (const name of names) writeFileSync(path.join(dir, name), '', { mode: 0o600 })
    for (const key of fallbackReads.keys()) {
      if (key.startsWith(this.fallbackKeyPrefix(conversationId))) fallbackReads.delete(key)
    }
  }

  write(conversationId: string, parentRequestId: string, detail: CodexSubagentDetail): void {
    if (this.isDeleted(conversationId, parentRequestId)) {
      // A receipt may reach the worker after the parent was already pruned.
      this.invalidate(conversationId, [`child-${hash(detail.threadId)}`])
      return
    }
    const dir = this.dir(conversationId)
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    // Separate request files prevent an old worker's cleanup or late write from
    // replacing a newer parent's capture of the same native child.
    const file = path.join(dir, `${hash(detail.threadId)}-${hash(parentRequestId)}.json`)
    const saved = { version: 1, ownerPid: process.pid, conversationId, parentRequestId, detail } satisfies StoredChild
    try {
      writeAtomic(file, saved)
      // The main process polls lightweight summaries, not every child's output.
      writeAtomic(`${file}.summary`, { ...saved, detail: { ...detail, runs: [], error: undefined } })
    } finally {
      // Deletion can race a synchronous write in another process. Readers also
      // check the marker, and the writer removes any files it just published.
      if (this.isDeleted(conversationId, parentRequestId)) {
        this.invalidate(conversationId, [`child-${hash(detail.threadId)}`])
        rmSync(file, { force: true })
        rmSync(`${file}.summary`, { force: true })
      }
    }
  }

  read(conversationId: string, threadId?: string): CodexSubagentsResponse {
    const agents: CodexSubagentsResponse['agents'] = []
    if (this.isDeleted(conversationId)) return { ok: true, agents }
    const byThread = new Map<string, CodexSubagentDetail>()
    let detail: CodexSubagentDetail | undefined
    let names: string[]
    try { names = readdirSync(this.dir(conversationId)) } catch { return { ok: true, agents } }
    for (const name of names) {
      if (!captureName.test(name)) continue
      try {
        const file = path.join(this.dir(conversationId), name)
        const selected = threadId && (name === `${hash(threadId)}.json` || name.startsWith(`${hash(threadId)}-`))
        const saved = JSON.parse(readFileSync(selected ? file : `${file}.summary`, 'utf8')) as StoredChild
        if (saved.version !== 1 || saved.conversationId !== conversationId || !saved.detail?.threadId) continue
        if (this.isDeleted(conversationId, saved.parentRequestId)) continue
        const child = saved.detail
        // A crashed worker cannot keep a persisted child spinning forever.
        if (child.status === 'running') {
          try { process.kill(saved.ownerPid, 0) } catch { child.status = 'interrupted' }
        }
        const prior = byThread.get(child.threadId)
        if (!prior || child.updatedAt >= prior.updatedAt) byThread.set(child.threadId, child)
      } catch { /* One incomplete/corrupt child does not hide the others. */ }
    }
    for (const child of byThread.values()) {
      const { runs: _runs, error: _error, ...summary } = child
      agents.push(summary)
      if (child.threadId === threadId) detail = child
    }
    return { ok: true, agents: agents.sort((a, b) => b.updatedAt - a.updatedAt), ...(detail ? { detail } : {}) }
  }

  async readWithFallback(conversationId: string, threadId: string | undefined,
    readHistory: (threadId: string) => Promise<CodexSubagentDetail | undefined>): Promise<CodexSubagentsResponse> {
    const result = this.read(conversationId, threadId)
    if (!threadId || result.detail || this.isDeleted(conversationId) || this.isChildRemoved(conversationId, threadId)) return result
    const version = this.invalidationVersion(conversationId)
    // IPC creates a fresh store per read. Share a bounded cache (including
    // in-flight reads) so idle split tabs do not spawn a Codex process each second.
    // Local captures above always win, so a new parent turn updates immediately.
    const key = this.fallbackKeyPrefix(conversationId) + threadId
    let cached = fallbackReads.get(key)
    if (!cached || cached.expiresAt <= Date.now()) {
      fallbackReads.delete(key)
      while (fallbackReads.size >= FALLBACK_CACHE_LIMIT) {
        const oldest = fallbackReads.keys().next().value
        if (oldest === undefined) break
        fallbackReads.delete(oldest)
      }
      cached = { expiresAt: Date.now() + FALLBACK_CACHE_MS, detail: Promise.resolve().then(() =>
        version === this.invalidationVersion(conversationId) ? readHistory(threadId) : undefined) }
      const entry = cached
      entry.detail = entry.detail.catch(error => { entry.expiresAt = Date.now() + 5_000; throw error })
      fallbackReads.set(key, entry)
    }
    const detail = await cached.detail
    // Pruning during an RPC invalidates that response, but later reads of an
    // unrelated retained child remain eligible for native history.
    const current = this.read(conversationId, threadId)
    if (current.detail || version !== this.invalidationVersion(conversationId)
      || this.isDeleted(conversationId) || this.isChildRemoved(conversationId, threadId)) return current
    if (!detail) return result
    const { runs: _runs, error: _error, ...summary } = detail
    return { ...result, detail, agents: [...result.agents.filter(agent => agent.threadId !== threadId), summary] }
  }

  deleteRun(conversationId: string, requestIds: ReadonlySet<string>, childThreadIds: ReadonlySet<string> = new Set()): void {
    if (!requestIds.size) return
    this.invalidate(conversationId, [...[...requestIds].map(hash), ...[...childThreadIds].map(id => `child-${hash(id)}`)])
    try {
      for (const name of readdirSync(this.dir(conversationId))) {
        if (!captureName.test(name)) continue
        const file = path.join(this.dir(conversationId), name)
        try {
          const saved = JSON.parse(readFileSync(file, 'utf8')) as StoredChild
          if (requestIds.has(saved.parentRequestId)) {
            this.invalidate(conversationId, [`child-${hash(saved.detail.threadId)}`])
            rmSync(file, { force: true })
            rmSync(`${file}.summary`, { force: true })
          }
        } catch { /* Best-effort retention cleanup. */ }
      }
    } catch { /* No captured children. */ }
  }

  deleteConversation(conversationId: string): void {
    this.invalidate(conversationId, ['conversation'])
    rmSync(this.dir(conversationId), { recursive: true, force: true })
  }
}
