import type { ProjectGitDiffLiveTurnMessage } from '@shared/internal-pages/contracts/diffs'
import {
  browserShellSolTurnStore,
  type BrowserShellSolTurnCompletion,
} from './browser-shell-sol-turn-store'

const latestUpdateByConversationProject = new Map<string, ProjectGitDiffLiveTurnMessage>()

function updateKey(update: ProjectGitDiffLiveTurnMessage): string {
  return `${update.conversationId}\0${update.projectPath}`
}

function rememberLatestUpdate(update: ProjectGitDiffLiveTurnMessage): void {
  const key = updateKey(update)
  const current = latestUpdateByConversationProject.get(key)
  if (current && current.turnIndex > update.turnIndex) return
  latestUpdateByConversationProject.set(key, update)
}

export function projectGitDiffLiveTurnUpdateFromCompletion(
  completion: BrowserShellSolTurnCompletion,
): ProjectGitDiffLiveTurnMessage | null {
  const hasFileChanges = completion.events.some((event) => event.kind === 'file.patch.updated')
  const projectPath = completion.projectPath?.trim()
  if (!hasFileChanges || !projectPath) return null

  return {
    conversationId: completion.conversationId,
    projectPath,
    turnId: completion.turnId,
    turnIndex: completion.turnIndex,
  }
}

export function subscribeProjectGitDiffLiveTurnUpdates(
  listener: (update: ProjectGitDiffLiveTurnMessage) => void,
): () => void {
  for (const update of latestUpdateByConversationProject.values()) listener(update)
  return browserShellSolTurnStore.subscribeTurnCompleted((completion) => {
    const update = projectGitDiffLiveTurnUpdateFromCompletion(completion)
    if (!update) return
    rememberLatestUpdate(update)
    listener(update)
  })
}
