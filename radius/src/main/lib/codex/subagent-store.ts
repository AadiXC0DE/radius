import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { CodexSubagentDetail, CodexSubagentsResponse } from '@inspector/chat-core'
import { radiusBrowserStatePath } from '../persistence/radius-browser-state.ts'

const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const captureName = /^[a-f0-9]{64}(?:-[a-f0-9]{64})?\.json$/
type StoredChild = { version: 1; ownerPid: number; conversationId: string; parentRequestId: string; detail: CodexSubagentDetail }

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
  }

  write(conversationId: string, parentRequestId: string, detail: CodexSubagentDetail): void {
    if (this.isDeleted(conversationId, parentRequestId)) return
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
    // Native history may still contain removed turns. After pruning, only
    // retained captures are eligible; deletion must not trigger a remote reload.
    if (!threadId || result.detail || existsSync(this.invalidationDir(conversationId))) return result
    const detail = await readHistory(threadId)
    // The user may have deleted/replaced the conversation during the RPC.
    if (existsSync(this.invalidationDir(conversationId))) return this.read(conversationId, threadId)
    if (!detail) return result
    const { runs: _runs, error: _error, ...summary } = detail
    return { ...result, detail, agents: [...result.agents.filter(agent => agent.threadId !== threadId), summary] }
  }

  deleteRun(conversationId: string, requestIds: ReadonlySet<string>): void {
    if (!requestIds.size) return
    this.invalidate(conversationId, [...requestIds].map(hash))
    try {
      for (const name of readdirSync(this.dir(conversationId))) {
        if (!captureName.test(name)) continue
        const file = path.join(this.dir(conversationId), name)
        try {
          const saved = JSON.parse(readFileSync(file, 'utf8')) as StoredChild
          if (requestIds.has(saved.parentRequestId)) {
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
