import path from 'node:path'
import type { InspectorAttachment, InspectorChangedFile, InspectorChangedFolder } from '@shared/chat/inspector'
import { findGitRoot } from '../project-git/iso-git'
import { summarizeTurnEdits } from '../project-git/turn-diff'
import { SubagentStore } from './subagent-store'
import type { ChatTurnService } from './chat-turn-service'

type TurnReader = Pick<ChatTurnService, 'listConversationTurns' | 'getFileChangeSummariesForTurn'>

/** Read only this conversation's journal and child receipts. A dirty checkout is not a receipt. */
export async function readInspectorChanges(
  conversationId: string, turns: TurnReader, attachments: readonly InspectorAttachment[], children = new SubagentStore(),
): Promise<InspectorChangedFolder[]> {
  const files = new Map<string, InspectorChangedFile>()
  function add(file: InspectorChangedFile) {
    const prior = files.get(file.path)
    files.set(file.path, { ...file, additions: file.additions + (prior?.additions ?? 0), deletions: file.deletions + (prior?.deletions ?? 0) })
  }
  const parentPaths = new Map<string, Set<string>>()
  for (const turn of turns.listConversationTurns(conversationId)) {
    if (turn.remoteHost) continue
    const captured = new Set<string>()
    parentPaths.set(turn.requestId, captured)
    const rows = turns.getFileChangeSummariesForTurn(turn.id)
    for (const [projectPath, records] of Map.groupBy(rows, row => row.projectPath)) {
      if (!projectPath || !path.isAbsolute(projectPath)) continue
      for (const file of summarizeTurnEdits(records)) {
        const target = path.join(projectPath, file.path)
        captured.add(target)
        add({ path: target, additions: file.additions, deletions: file.deletions,
          review: { projectPath, path: file.path, turnId: turn.id } })
      }
    }
  }
  children.read(conversationId, undefined, (child, owner) => {
    const captured = parentPaths.get(owner)
    if (!captured) return
    for (const run of child.runs) {
      for (const file of run.changedFiles ?? []) {
        if (path.isAbsolute(file.path) && !captured.has(file.path)) add({ ...file, threadId: child.threadId })
      }
    }
  })
  for (const attachment of attachments) {
    if (attachment.kind === 'file' && path.isAbsolute(attachment.target) && !files.has(attachment.target)) {
      files.set(attachment.target, { path: attachment.target, outputOnly: true, additions: 0, deletions: 0 })
    }
  }

  const folders = new Map<string, InspectorChangedFolder>()
  for (const [dir, entries] of Map.groupBy(files.values(), file => path.dirname(file.path))) {
    const root = await findGitRoot(dir)
    const folderPath = root ?? dir
    const folder = folders.get(folderPath) ?? { path: folderPath, isGit: !!root, files: [] }
    folder.files.push(...entries)
    folders.set(folderPath, folder)
  }
  return [...folders.values()].sort((a, b) => a.path.localeCompare(b.path))
}
