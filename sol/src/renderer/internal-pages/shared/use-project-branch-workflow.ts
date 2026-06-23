import { useCallback } from 'react'
import type {
  ProjectGitBranchWorkflowMetadata,
  ProjectGitCommitCheckoutRequest,
} from '../../features/project-git/hooks/use-project-git-branch-workflow'
import { useProjectGitBranchWorkflow } from '../../features/project-git/hooks/use-project-git-branch-workflow'
import type { NewtabProjectGitRequestMetadata } from '@shared/internal-pages/contracts/chat'
import type { ProjectGitStatusResponse } from '@shared/project-git/contracts'

interface ProjectBranchWorkflowOptions {
  projectPath: string | null
  post: ProjectBranchWorkflowPost
  isBranchMenuOpen: boolean
  closeMenu: () => void
  surface?: 'newtab' | 'chat'
}

type ProjectBranchWorkflowPost = {
  (
    channel: 'chat:project-branches-refresh',
    payload: { projectPath: string | null } & NewtabProjectGitRequestMetadata,
  ): void
  (
    channel: 'chat:project-branch-checkout',
    payload: {
      projectPath: string | null
      branchName: string
    } & NewtabProjectGitRequestMetadata,
  ): void
  (
    channel: 'chat:project-branch-create-checkout',
    payload: {
      projectPath: string | null
      branchName: string
    } & NewtabProjectGitRequestMetadata,
  ): void
  (
    channel: 'chat:project-branch-commit-checkout',
    payload: {
      projectPath: string | null
      branchName: string
      message: string
      includeUnstaged?: boolean
    } & NewtabProjectGitRequestMetadata,
  ): void
  (
    channel: 'newtab:project-branches-refresh',
    payload: { projectPath: string | null } & NewtabProjectGitRequestMetadata,
  ): void
  (
    channel: 'newtab:project-branch-checkout',
    payload: {
      projectPath: string | null
      branchName: string
    } & NewtabProjectGitRequestMetadata,
  ): void
  (
    channel: 'newtab:project-branch-create-checkout',
    payload: {
      projectPath: string | null
      branchName: string
    } & NewtabProjectGitRequestMetadata,
  ): void
  (
    channel: 'newtab:project-branch-commit-checkout',
    payload: {
      projectPath: string | null
      branchName: string
      message: string
      includeUnstaged?: boolean
    } & NewtabProjectGitRequestMetadata,
  ): void
}

export function useProjectBranchWorkflow({
  projectPath,
  post,
  closeMenu,
  surface = 'newtab',
}: ProjectBranchWorkflowOptions) {
  const refreshBranches = useCallback(
    (metadata: ProjectGitBranchWorkflowMetadata) => {
      if (!projectPath) {
        return
      }
      post(surface === 'chat' ? 'chat:project-branches-refresh' : 'newtab:project-branches-refresh', {
        projectPath,
        ...metadata,
      })
    },
    [post, projectPath, surface],
  )

  const checkoutBranch = useCallback(
    (branchName: string, metadata: ProjectGitBranchWorkflowMetadata) => {
      if (!projectPath) {
        return
      }
      post(surface === 'chat' ? 'chat:project-branch-checkout' : 'newtab:project-branch-checkout', {
        projectPath,
        branchName,
        ...metadata,
      })
    },
    [post, projectPath, surface],
  )

  const createAndCheckoutBranch = useCallback(
    (branchName: string, metadata: ProjectGitBranchWorkflowMetadata) => {
      if (!projectPath) {
        return
      }
      post(surface === 'chat' ? 'chat:project-branch-create-checkout' : 'newtab:project-branch-create-checkout', {
        projectPath,
        branchName,
        ...metadata,
      })
    },
    [post, projectPath, surface],
  )

  const commitAndCheckoutBranch = useCallback(
    (
      request: ProjectGitCommitCheckoutRequest,
      metadata: ProjectGitBranchWorkflowMetadata,
    ) => {
      if (!projectPath) {
        return
      }
      post(surface === 'chat' ? 'chat:project-branch-commit-checkout' : 'newtab:project-branch-commit-checkout', {
        projectPath,
        ...request,
        ...metadata,
      })
    },
    [post, projectPath, surface],
  )

  const workflow = useProjectGitBranchWorkflow({
    projectPath,
    onRefreshBranches: refreshBranches,
    onCheckoutBranch: checkoutBranch,
    onCreateAndCheckoutBranch: createAndCheckoutBranch,
    onCommitAndCheckoutBranch: commitAndCheckoutBranch,
  })
  const {
    handleStatusResponse,
    selectBranch: selectWorkflowBranch,
    openCreateBranch: openWorkflowCreateBranch,
  } = workflow

  const handleProjectBranchesUpdated = useCallback(
    (payload: ProjectGitStatusResponse) => {
      handleStatusResponse(payload)
    },
    [handleStatusResponse],
  )

  const selectBranch = useCallback(
    (branchName: string) => {
      selectWorkflowBranch(branchName)
      closeMenu()
    },
    [closeMenu, selectWorkflowBranch],
  )

  const openCreateBranch = useCallback(() => {
    openWorkflowCreateBranch()
    closeMenu()
  }, [closeMenu, openWorkflowCreateBranch])

  return {
    ...workflow,
    handleProjectBranchesUpdated,
    selectBranch,
    openCreateBranch,
  } as const
}
