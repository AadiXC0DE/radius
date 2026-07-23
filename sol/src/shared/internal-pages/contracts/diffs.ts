export const PROJECT_GIT_DIFF_SET_TURN_FILES_CHANNEL = 'project-git-diff:set-turn-files'
export const PROJECT_GIT_DIFF_STATS_CHANGED_CHANNEL = 'project-git-diff:stats-changed'

export interface ProjectGitDiffTurnFileMessage {
  path: string
  projectPath?: string | null
  additions: number
  deletions: number
  displayDiffContent?: string | null
  diffContent?: string | null
  firstChangedLine?: number | null
}

export interface ProjectGitDiffSetTurnFilesMessage {
  projectPath: string
  conversationId?: string | null
  turnId?: string | null
  files: ProjectGitDiffTurnFileMessage[]
}

export interface ProjectGitDiffStatsChangedMessage {
  projectPath: string
  mode: 'branch' | 'staged' | 'unstaged'
  baseBranch?: string | null
  conversationId?: string | null
  turnId?: string | null
  additions: number
  deletions: number
  partialTotals?: boolean
}
