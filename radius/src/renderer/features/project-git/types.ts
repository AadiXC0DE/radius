import type { ProjectGitStatusResponse } from '@shared/project-git/contracts'

export type ProjectGitFailure = Extract<ProjectGitStatusResponse, { success: false }>

export interface ProjectGitBlockedCheckout {
  branchName: string
  error: ProjectGitFailure
}
