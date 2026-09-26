import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  ProjectGitBranch,
  ProjectGitRequestKind,
  ProjectGitStatusResponse,
} from '@shared/project-git/contracts'
import { NEWTAB_ATTACHED_PROJECT_PLACEHOLDER_PATH } from '@shared/internal-pages/contracts/chat'
import { debugProjectGitBranchSync } from '../debug/project-git-branch-sync-debug'
import { createProjectGitBlockedCheckout } from '../lib/blocked-checkout'
import type { ProjectGitBlockedCheckout } from '../types'

export interface ProjectGitBranchWorkflowMetadata {
  requestId: number
  requestKind: ProjectGitRequestKind
}

export interface ProjectGitCommitCheckoutRequest {
  branchName: string
  includeUnstaged: boolean
  message: string
}

export interface UseProjectGitBranchWorkflowOptions {
  projectPath: string | null
  onRefreshBranches: (metadata: ProjectGitBranchWorkflowMetadata) => void
  onCheckoutBranch: (
    branchName: string,
    metadata: ProjectGitBranchWorkflowMetadata,
  ) => void
  onCreateAndCheckoutBranch: (
    branchName: string,
    metadata: ProjectGitBranchWorkflowMetadata,
  ) => void
  onCommitAndCheckoutBranch: (
    request: ProjectGitCommitCheckoutRequest,
    metadata: ProjectGitBranchWorkflowMetadata,
  ) => void
}

export type ProjectGitBranchWorkflowCommandResult =
  | { kind: 'noop' }
  | { kind: 'requested' }

export type ProjectGitBranchWorkflowResponseResult =
  | { kind: 'ignored' }
  | { kind: 'handled'; currentBranchMissing: boolean }

interface ProjectGitBranchState {
  projectPath: string | null
  response: ProjectGitStatusResponse
}

function responseMatchesProjectPath(
  responseProjectPath: string,
  projectPath: string | null,
): boolean {
  const normalizedProjectPath = projectPath?.trim() || null
  if (!normalizedProjectPath) return false
  if (normalizedProjectPath === NEWTAB_ATTACHED_PROJECT_PLACEHOLDER_PATH) return true
  return responseProjectPath.trim() === normalizedProjectPath
}

export function useProjectGitBranchWorkflow({
  projectPath,
  onRefreshBranches,
  onCheckoutBranch,
  onCreateAndCheckoutBranch,
  onCommitAndCheckoutBranch,
}: UseProjectGitBranchWorkflowOptions) {
  const [branchState, setBranchState] =
    useState<ProjectGitBranchState | null>(null)
  const [pendingBranchName, setPendingBranchName] = useState<string | null>(null)
  const [branchError, setBranchError] = useState<string | null>(null)
  const [createBranchOpen, setCreateBranchOpen] = useState(false)
  const [newBranchName, setNewBranchName] = useState('')
  const [blockedCheckout, setBlockedCheckout] =
    useState<ProjectGitBlockedCheckout | null>(null)
  const [isCommitModalOpen, setIsCommitModalOpen] = useState(false)
  const [isCommitting, setIsCommitting] = useState(false)
  const [commitError, setCommitError] = useState<string | null>(null)
  const requestIdRef = useRef(0)
  const latestRefreshRequestIdRef = useRef(0)
  const activeBranchOperationRequestIdRef = useRef(0)
  const requestProjectPathByIdRef = useRef(new Map<number, string | null>())
  const pendingCreateBranchRef = useRef<string | null>(null)
  const pendingCreateBranchProjectPathRef = useRef<string | null>(null)
  const pendingBranchRef = useRef<string | null>(null)
  const pendingBranchProjectPathRef = useRef<string | null>(null)

  const scopedBranchState = branchState?.projectPath === projectPath
    ? branchState.response
    : null
  const projectBranchState = scopedBranchState?.success ? scopedBranchState : null
  const hasResolvedBranchStatus = projectBranchState !== null
  const currentBranch = projectBranchState?.currentBranch ?? null
  const branchOptions: ProjectGitBranch[] = projectBranchState?.branches ?? []
  const branchNames = branchOptions.map((branch) => branch.name)
  const activePendingBranchName = pendingBranchProjectPathRef.current === projectPath
    ? pendingBranchName
    : null
  const isSwitchingBranch = activePendingBranchName !== null

  const nextRequestMetadata = useCallback(
    (requestKind: ProjectGitRequestKind): ProjectGitBranchWorkflowMetadata => {
      const requestId = requestIdRef.current + 1
      requestIdRef.current = requestId
      requestProjectPathByIdRef.current.set(requestId, projectPath)
      if (requestKind === 'refresh') {
        latestRefreshRequestIdRef.current = requestId
      } else {
        activeBranchOperationRequestIdRef.current = requestId
      }
      return { requestId, requestKind }
    },
    [projectPath],
  )

  const shouldIgnoreStatusResponse = useCallback(
    (payload: ProjectGitStatusResponse): boolean => {
      const requestProjectPath = payload.requestId == null
        ? undefined
        : requestProjectPathByIdRef.current.get(payload.requestId)
      if (
        requestProjectPath !== undefined
          ? requestProjectPath !== projectPath
          : !responseMatchesProjectPath(payload.projectPath, projectPath)
      ) {
        return true
      }
      const hasPendingBranchForProject = (
        pendingBranchProjectPathRef.current === projectPath
        && pendingBranchRef.current !== null
      )
      const hasPendingCreateForProject = (
        pendingCreateBranchProjectPathRef.current === projectPath
        && pendingCreateBranchRef.current !== null
      )
      const hasActiveOperationForProject = (
        activeBranchOperationRequestIdRef.current !== 0
        && requestProjectPathByIdRef.current.get(
          activeBranchOperationRequestIdRef.current,
        ) === projectPath
      )
      if (!payload.requestKind && hasActiveOperationForProject) {
        return true
      }
      if (payload.requestKind === 'refresh') {
        if (
          hasPendingBranchForProject
          || hasPendingCreateForProject
          || hasActiveOperationForProject
        ) {
          return true
        }
        if (latestRefreshRequestIdRef.current > 0 && payload.requestId == null) {
          return true
        }
        return (
          payload.requestId != null &&
          payload.requestId !== latestRefreshRequestIdRef.current
        )
      }

      if (payload.requestKind) {
        if (!hasActiveOperationForProject) {
          return true
        }
        return (
          payload.requestId != null &&
          payload.requestId !== activeBranchOperationRequestIdRef.current
        )
      }

      return false
    },
    [projectPath],
  )

  const resetProjectBranches = useCallback(
    (options?: { closeCreateBranch?: boolean }) => {
      setBranchState(null)
      setPendingBranchName(null)
      setBranchError(null)
      pendingCreateBranchRef.current = null
      pendingCreateBranchProjectPathRef.current = null
      pendingBranchRef.current = null
      pendingBranchProjectPathRef.current = null
      setBlockedCheckout(null)
      setIsCommitModalOpen(false)
      setIsCommitting(false)
      setCommitError(null)
      activeBranchOperationRequestIdRef.current = 0
      if (options?.closeCreateBranch) {
        setCreateBranchOpen(false)
      }
    },
    [],
  )

  const refreshBranches = useCallback((): ProjectGitBranchWorkflowCommandResult => {
    if (!projectPath) {
      return { kind: 'noop' }
    }
    setBranchError(null)
    onRefreshBranches(nextRequestMetadata('refresh'))
    return { kind: 'requested' }
  }, [nextRequestMetadata, onRefreshBranches, projectPath])

  useEffect(() => {
    resetProjectBranches()
    if (!projectPath) {
      return
    }
    refreshBranches()
  }, [projectPath, refreshBranches, resetProjectBranches])

  const handleStatusResponse = useCallback(
    (
      payload: ProjectGitStatusResponse,
    ): ProjectGitBranchWorkflowResponseResult => {
      const ignored = shouldIgnoreStatusResponse(payload)
      debugProjectGitBranchSync('workflow:status-received', {
        projectPath,
        requestId: payload.requestId ?? null,
        requestKind: payload.requestKind ?? null,
        success: payload.success,
        responseBranch: payload.currentBranch,
        pendingBranch: pendingBranchRef.current,
        pendingCreateBranch: pendingCreateBranchRef.current,
        activeOperationRequestId: activeBranchOperationRequestIdRef.current,
        ignored,
      })
      if (ignored) {
        if (payload.requestId != null) {
          requestProjectPathByIdRef.current.delete(payload.requestId)
        }
        return { kind: 'ignored' }
      }

      const attemptedBranch =
        pendingCreateBranchProjectPathRef.current === projectPath
          ? pendingCreateBranchRef.current
          : pendingBranchProjectPathRef.current === projectPath
            ? pendingBranchRef.current
            : null
      if (payload.requestKind && payload.requestKind !== 'refresh') {
        activeBranchOperationRequestIdRef.current = 0
      }
      if (payload.requestId != null) {
        requestProjectPathByIdRef.current.delete(payload.requestId)
      }
      setPendingBranchName(null)
      pendingBranchRef.current = null
      pendingBranchProjectPathRef.current = null
      setIsCommitting(false)

      if (payload.success) {
        setBranchState({ projectPath, response: payload })
        debugProjectGitBranchSync('workflow:status-applied', {
          projectPath,
          requestId: payload.requestId ?? null,
          requestKind: payload.requestKind ?? null,
          currentBranch: payload.currentBranch,
        })
        if (
          pendingCreateBranchRef.current &&
          payload.currentBranch === pendingCreateBranchRef.current
        ) {
          setCreateBranchOpen(false)
          setNewBranchName('')
        }
        pendingCreateBranchRef.current = null
        pendingCreateBranchProjectPathRef.current = null
        setBlockedCheckout(null)
        setIsCommitModalOpen(false)
        setCommitError(null)
        setBranchError(null)
        return {
          kind: 'handled',
          currentBranchMissing: !payload.currentBranch,
        }
      } else {
        pendingCreateBranchRef.current = null
        pendingCreateBranchProjectPathRef.current = null
        const blocked = createProjectGitBlockedCheckout(attemptedBranch, payload)
        if (blocked) {
          setBlockedCheckout(blocked)
          setIsCommitModalOpen(false)
          setCommitError(null)
          setBranchError(null)
        } else if (payload.requestKind === 'commit-checkout') {
          setCommitError(payload.error)
          setBranchError(null)
        } else {
          setBlockedCheckout(null)
          setIsCommitModalOpen(false)
          setCommitError(null)
          setBranchError(payload.error)
        }
        return { kind: 'handled', currentBranchMissing: false }
      }
    },
    [projectPath, shouldIgnoreStatusResponse],
  )

  const selectBranch = useCallback(
    (branchName: string): ProjectGitBranchWorkflowCommandResult => {
      if (
        !projectPath
        || branchName === currentBranch
        || (
          pendingBranchProjectPathRef.current === projectPath
          && pendingBranchRef.current !== null
        )
        || (
          activeBranchOperationRequestIdRef.current !== 0
          && requestProjectPathByIdRef.current.get(
            activeBranchOperationRequestIdRef.current,
          ) === projectPath
        )
      ) {
        debugProjectGitBranchSync('workflow:select-noop', {
          projectPath,
          branchName,
          currentBranch,
          pendingBranch: pendingBranchRef.current,
          activeOperationRequestId: activeBranchOperationRequestIdRef.current,
        })
        return { kind: 'noop' }
      }
      const metadata = nextRequestMetadata('checkout')
      debugProjectGitBranchSync('workflow:select-requested', {
        projectPath,
        branchName,
        currentBranch,
        ...metadata,
      })
      setPendingBranchName(branchName)
      pendingBranchRef.current = branchName
      pendingBranchProjectPathRef.current = projectPath
      setBranchError(null)
      setBlockedCheckout(null)
      setCommitError(null)
      onCheckoutBranch(branchName, metadata)
      return { kind: 'requested' }
    },
    [currentBranch, nextRequestMetadata, onCheckoutBranch, projectPath],
  )

  const openCreateBranch = useCallback(() => {
    setCreateBranchOpen(true)
    setBranchError(null)
    setNewBranchName('')
  }, [])

  const closeCreateBranch = useCallback(() => {
    setCreateBranchOpen(false)
    setBranchError(null)
    pendingCreateBranchRef.current = null
    pendingCreateBranchProjectPathRef.current = null
    pendingBranchRef.current = null
    pendingBranchProjectPathRef.current = null
    setPendingBranchName(null)
  }, [])

  const submitCreateBranch = useCallback((): ProjectGitBranchWorkflowCommandResult => {
    if (!projectPath) {
      return { kind: 'noop' }
    }
    const trimmedBranchName = newBranchName.trim()
    if (!trimmedBranchName) {
      return { kind: 'noop' }
    }
    pendingCreateBranchRef.current = trimmedBranchName
    pendingCreateBranchProjectPathRef.current = projectPath
    pendingBranchRef.current = trimmedBranchName
    pendingBranchProjectPathRef.current = projectPath
    setPendingBranchName(trimmedBranchName)
    setBranchError(null)
    setBlockedCheckout(null)
    setCommitError(null)
    onCreateAndCheckoutBranch(
      trimmedBranchName,
      nextRequestMetadata('create-checkout'),
    )
    return { kind: 'requested' }
  }, [
    newBranchName,
    nextRequestMetadata,
    onCreateAndCheckoutBranch,
    projectPath,
  ])

  const closeBlockedCheckout = useCallback(() => {
    setBlockedCheckout(null)
    setCommitError(null)
    setIsCommitModalOpen(false)
    setIsCommitting(false)
  }, [])

  const openCommitFlow = useCallback(() => {
    setBranchError(null)
    setCommitError(null)
    setIsCommitModalOpen(true)
  }, [])

  const commitAndSwitchBranch = useCallback(
    (
      message: string,
      options: { includeUnstaged: boolean },
    ): ProjectGitBranchWorkflowCommandResult => {
      if (!projectPath || !blockedCheckout) {
        return { kind: 'noop' }
      }
      setIsCommitting(true)
      setCommitError(null)
      pendingBranchRef.current = blockedCheckout.branchName
      pendingBranchProjectPathRef.current = projectPath
      onCommitAndCheckoutBranch(
        {
          branchName: blockedCheckout.branchName,
          includeUnstaged: options.includeUnstaged,
          message,
        },
        nextRequestMetadata('commit-checkout'),
      )
      return { kind: 'requested' }
    },
    [blockedCheckout, nextRequestMetadata, onCommitAndCheckoutBranch, projectPath],
  )

  return {
    branchOptions,
    branchNames,
    pendingBranchName: activePendingBranchName,
    branchError,
    createBranchOpen,
    newBranchName,
    blockedCheckout,
    isCommitModalOpen,
    isCommitting,
    commitError,
    hasResolvedBranchStatus,
    currentBranch,
    isSwitchingBranch,
    isCreatingBranch: (
      pendingCreateBranchProjectPathRef.current === projectPath
      && pendingCreateBranchRef.current !== null
    ),
    setNewBranchName,
    handleStatusResponse,
    resetProjectBranches,
    refreshBranches,
    selectBranch,
    openCreateBranch,
    closeCreateBranch,
    submitCreateBranch,
    openCommitFlow,
    closeBlockedCheckout,
    commitAndSwitchBranch,
  } as const
}
