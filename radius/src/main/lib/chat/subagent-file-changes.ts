import path from 'node:path'
import type { AgentRunEntry } from '@inspector/chat-core'

export function childFileChanges(changes: readonly { path: string; linesAdded: number; linesRemoved: number }[], cwd?: string): Pick<AgentRunEntry, 'changedFiles'> {
  const changedFiles = changes.flatMap(file => {
    if (!file.path || file.path.includes('\0') || (!path.isAbsolute(file.path) && !cwd)) return []
    return [{ path: path.resolve(cwd ?? '/', file.path), additions: file.linesAdded, deletions: file.linesRemoved }]
  })
  return changedFiles.length ? { changedFiles } : {}
}
