import type { ProjectGitBlockedCheckout, ProjectGitFailure } from '../types'

export function createProjectGitBlockedCheckout(
  branchName: string | null | undefined,
  error: ProjectGitFailure,
): ProjectGitBlockedCheckout | null {
  if (!branchName || error.errorType !== 'blocked-by-working-tree-changes') return null
  return { branchName, error }
}

export function getProjectGitBlockedCheckoutPaths(error: ProjectGitFailure): string[] {
  return error.conflictedPaths?.length
    ? error.conflictedPaths
    : error.changedFiles?.map((file) => file.path) ?? []
}
