import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { CodexSubagentDetail, CodexSubagentsResponse } from '@inspector/chat-core'
import { radiusBrowserStatePath } from '../persistence/radius-browser-state.ts'

const hash = (value: string) => createHash('sha256').update(value).digest('hex')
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

  write(conversationId: string, parentRequestId: string, detail: CodexSubagentDetail): void {
    const dir = this.dir(conversationId)
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const file = path.join(dir, `${hash(detail.threadId)}.json`)
    const saved = { version: 1, ownerPid: process.pid, conversationId, parentRequestId, detail } satisfies StoredChild
    writeAtomic(file, saved)
    // The main process polls lightweight summaries, not every child's output.
    writeAtomic(`${file}.summary`, { ...saved, detail: { ...detail, runs: [], error: undefined } })
  }

  read(conversationId: string, threadId?: string): CodexSubagentsResponse {
    const agents: CodexSubagentsResponse['agents'] = []
    let detail: CodexSubagentDetail | undefined
    let names: string[]
    try { names = readdirSync(this.dir(conversationId)) } catch { return { ok: true, agents } }
    for (const name of names) {
      if (!/^[a-f0-9]{64}\.json$/.test(name)) continue
      try {
        const file = path.join(this.dir(conversationId), name)
        const selected = threadId && name === `${hash(threadId)}.json`
        const saved = JSON.parse(readFileSync(selected ? file : `${file}.summary`, 'utf8')) as StoredChild
        if (saved.version !== 1 || saved.conversationId !== conversationId || !saved.detail?.threadId) continue
        const child = saved.detail
        // A crashed worker cannot keep a persisted child spinning forever.
        if (child.status === 'running') {
          try { process.kill(saved.ownerPid, 0) } catch { child.status = 'interrupted' }
        }
        const { runs: _runs, error: _error, ...summary } = child
        agents.push(summary)
        if (child.threadId === threadId) detail = child
      } catch { /* One incomplete/corrupt child does not hide the others. */ }
    }
    return { ok: true, agents: agents.sort((a, b) => b.updatedAt - a.updatedAt), ...(detail ? { detail } : {}) }
  }

  deleteRun(conversationId: string, requestIds: ReadonlySet<string>): void {
    try {
      for (const name of readdirSync(this.dir(conversationId))) {
        if (!/^[a-f0-9]{64}\.json$/.test(name)) continue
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
}
