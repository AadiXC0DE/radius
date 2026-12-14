import path from 'node:path'
import type { InspectorAttachment, InspectorChangedFile, InspectorChangedFolder, InspectorFileReview } from '@shared/chat/inspector'
import { findGitRoot } from '../project-git/iso-git'
import { summarizeTurnEdits } from '../project-git/turn-diff'
import { capturedChildFiles } from './subagent-file-changes'
import { childReviewTurnId } from './subagent-turn-diff'
import { SubagentStore } from './subagent-store'
import type { ChatTurnService } from './chat-turn-service'

type TurnReader = Pick<ChatTurnService, 'listConversationTurns' | 'getFileChangeSummariesForTurn'>

/** Read only this conversation's journal and child receipts. A dirty checkout is not a receipt. */
export async function readInspectorChanges(
  conversationId: string, turns: TurnReader, attachments: readonly InspectorAttachment[], children = new SubagentStore(),
): Promise<InspectorChangedFolder[]> {
  const files = new Map<string, InspectorChangedFile>()
  function add(target: string, edit: InspectorFileReview) {
    const file = files.get(target) ?? { path: target, additions: 0, deletions: 0, reviews: [] }
    file.additions += edit.additions
    file.deletions += edit.deletions
    const review = file.reviews.find(prior => prior.turnId === edit.turnId)
    if (review) {
      review.additions += edit.additions
      review.deletions += edit.deletions
    } else file.reviews.push(edit)
    files.set(target, file)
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
        add(target, { projectPath, path: file.path, turnId: turn.id, label: `Turn ${turn.activeTurnIndex + 1}`,
          additions: file.additions, deletions: file.deletions })
      }
    }
  }
  children.read(conversationId, undefined, (child, owner) => {
    const captured = parentPaths.get(owner)
    if (!captured) return
    for (const run of child.runs) {
      for (const file of capturedChildFiles(run)) {
        if (!path.isAbsolute(file.path) || captured.has(file.path)) continue
        add(file.path, { projectPath: path.dirname(file.path), path: path.basename(file.path),
          turnId: childReviewTurnId(child.threadId, run.turnId ?? run.key), label: `${child.name} · Turn ${run.turnIndex + 1}`,
          additions: file.additions, deletions: file.deletions })
      }
    }
  })
  for (const attachment of attachments) {
    if (attachment.kind === 'file' && path.isAbsolute(attachment.target) && !files.has(attachment.target)) {
      files.set(attachment.target, { path: attachment.target, outputOnly: true, additions: 0, deletions: 0, reviews: [] })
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
