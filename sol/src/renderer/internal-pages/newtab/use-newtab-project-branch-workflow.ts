import { useCallback, useEffect, useRef } from 'react'
import type {
  ProjectGitBranchWorkflowMetadata,
  ProjectGitCommitCheckoutRequest,
} from '../../features/project-git/hooks/use-project-git-branch-workflow'
import { useProjectGitBranchWorkflow } from '../../features/project-git/hooks/use-project-git-branch-workflow'
import type { NewtabProjectGitRequestMetadata } from '@shared/internal-pages/contracts/newtab'
import type { ProjectGitStatusResponse } from '@shared/project-git/contracts'

interface NewtabProjectBranchWorkflowOptions {
  projectPath: string | null
  post: NewtabProjectBranchWorkflowPost
  isBranchMenuOpen: boolean
  closeMenu: () => void
}

type NewtabProjectBranchWorkflowPost = {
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

export function useNewtabProjectBranchWorkflow({
  projectPath,
  post,
  isBranchMenuOpen,
  closeMenu,
}: NewtabProjectBranchWorkflowOptions) {
  const isBranchMenuOpenRef = useRef(isBranchMenuOpen)
  useEffect(() => {
    isBranchMenuOpenRef.current = isBranchMenuOpen
  }, [isBranchMenuOpen])

  const refreshBranches = useCallback(
    (metadata: ProjectGitBranchWorkflowMetadata) => {
      if (!projectPath) {
        return
      }
      post('newtab:project-branches-refresh', {
        projectPath,
        ...metadata,
      })
    },
    [post, projectPath],
  )

  const checkoutBranch = useCallback(
    (branchName: string, metadata: ProjectGitBranchWorkflowMetadata) => {
      if (!projectPath) {
        return
      }
      post('newtab:project-branch-checkout', {
        projectPath,
        branchName,
        ...metadata,
      })
    },
    [post, projectPath],
  )

  const createAndCheckoutBranch = useCallback(
    (branchName: string, metadata: ProjectGitBranchWorkflowMetadata) => {
      if (!projectPath) {
        return
      }
      post('newtab:project-branch-create-checkout', {
        projectPath,
        branchName,
        ...metadata,
      })
    },
    [post, projectPath],
  )

  const commitAndCheckoutBranch = useCallback(
    (
      request: ProjectGitCommitCheckoutRequest,
      metadata: ProjectGitBranchWorkflowMetadata,
    ) => {
      if (!projectPath) {
        return
      }
      post('newtab:project-branch-commit-checkout', {
        projectPath,
        ...request,
        ...metadata,
      })
    },
    [post, projectPath],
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
      const result = handleStatusResponse(payload)
      if (
        result.kind === 'handled' &&
        result.currentBranchMissing &&
        isBranchMenuOpenRef.current
      ) {
        closeMenu()
      }
    },
    [closeMenu, handleStatusResponse],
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
