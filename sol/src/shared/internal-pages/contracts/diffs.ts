export const PROJECT_GIT_DIFF_SET_TURN_FILES_CHANNEL = 'project-git-diff:set-turn-files'

export interface ProjectGitDiffTurnFileMessage {
  path: string
  additions: number
  deletions: number
  displayDiffContent?: string | null
  diffContent?: string | null
  firstChangedLine?: number | null
}

export interface ProjectGitDiffSetTurnFilesMessage {
  projectPath: string
  turnId?: string | null
  files: ProjectGitDiffTurnFileMessage[]
}
