import * as React from 'react'
import { ChevronDown, GitBranch } from 'lucide-react'

import type { ProjectGitStatusResponse } from '@shared/project-git/contracts'
import { ProjectGitBlockedCheckoutModal } from '@renderer/features/project-git/components/project-git-blocked-checkout-modal'
import { ProjectGitBranchMenu } from '@renderer/features/project-git/components/project-git-branch-menu'
import { ProjectGitCommitCheckoutModal } from '@renderer/features/project-git/components/project-git-commit-checkout-modal'
import { ProjectGitCreateBranchModal } from '@renderer/features/project-git/components/project-git-create-branch-modal'
import { createProjectGitBlockedCheckout } from '@renderer/features/project-git/lib/blocked-checkout'
import type { ProjectGitBlockedCheckout, ProjectGitFailure } from '@renderer/features/project-git/types'

interface ChatBranchDropdownProps {
  projectPath?: string | null
}

export function ChatBranchDropdown({ projectPath }: ChatBranchDropdownProps) {
  const [status, setStatus] = React.useState<ProjectGitStatusResponse | null>(null)
  const [isOpen, setIsOpen] = React.useState(false)
  const [pendingBranchName, setPendingBranchName] = React.useState<string | null>(null)
  const [isCreateOpen, setIsCreateOpen] = React.useState(false)
  const [newBranchName, setNewBranchName] = React.useState('')
  const [branchError, setBranchError] = React.useState<string | null>(null)
  const [pendingCreateBranchName, setPendingCreateBranchName] = React.useState<string | null>(null)
  const [blockedCheckout, setBlockedCheckout] = React.useState<ProjectGitBlockedCheckout | null>(null)
  const [isCommitModalOpen, setIsCommitModalOpen] = React.useState(false)
  const [isCommitting, setIsCommitting] = React.useState(false)
  const [commitError, setCommitError] = React.useState<string | null>(null)
  const rootRef = React.useRef<HTMLDivElement | null>(null)
  const requestSeqRef = React.useRef(0)
  const latestStatusRequestIdRef = React.useRef(0)
  const activeOperationRequestIdRef = React.useRef(0)

  const nextRequestId = React.useCallback(() => {
    requestSeqRef.current += 1
    return requestSeqRef.current
  }, [])

  const closeCreateBranch = React.useCallback(() => {
    setIsCreateOpen(false)
    setNewBranchName('')
    setPendingCreateBranchName(null)
    setPendingBranchName(null)
    setBranchError(null)
  }, [])

  const refreshStatus = React.useCallback(async () => {
    if (!projectPath) {
      setStatus(null)
      return
    }

    const requestId = nextRequestId()
    latestStatusRequestIdRef.current = requestId
    const nextStatus = await window.browserShell.projectGit.status({ projectPath })
    if (latestStatusRequestIdRef.current !== requestId || activeOperationRequestIdRef.current !== 0) return
    setStatus(nextStatus)
    setBranchError(nextStatus.success ? null : nextStatus.error)
  }, [nextRequestId, projectPath])

  React.useEffect(() => {
    let disposed = false

    const loadStatus = async () => {
      if (!projectPath) {
        setStatus(null)
        setIsOpen(false)
        return
      }

      const requestId = nextRequestId()
      latestStatusRequestIdRef.current = requestId
      const nextStatus = await window.browserShell.projectGit.status({ projectPath })
      if (disposed || latestStatusRequestIdRef.current !== requestId || activeOperationRequestIdRef.current !== 0) return
      setStatus(nextStatus)
      if (!nextStatus.success || !nextStatus.currentBranch) {
        setIsOpen(false)
      }
    }

    setPendingBranchName(null)
    setPendingCreateBranchName(null)
    setBlockedCheckout(null)
    setIsCommitModalOpen(false)
    setIsCommitting(false)
    setCommitError(null)
    activeOperationRequestIdRef.current = 0
    setBranchError(null)
    void loadStatus()

    return () => {
      disposed = true
    }
  }, [nextRequestId, projectPath])

  React.useEffect(() => {
    if (!isOpen) return

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Node && rootRef.current?.contains(target)) return
      setIsOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsOpen(false)
    }

    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)

    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [isOpen])

  const projectBranchStatus = status?.success ? status : null
  const currentBranch = projectBranchStatus?.currentBranch ?? null
  const branches = projectBranchStatus?.branches ?? []
  const branchNames = branches.map((branch) => branch.name)

  const handleToggle = React.useCallback(() => {
    setIsOpen((wasOpen) => !wasOpen)
    void refreshStatus()
  }, [refreshStatus])

  const handleBranchFailure = React.useCallback((branchName: string, response: ProjectGitFailure) => {
    const blocked = createProjectGitBlockedCheckout(branchName, response)
    if (blocked) {
      setBlockedCheckout(blocked)
      setIsCommitModalOpen(false)
      setCommitError(null)
      setBranchError(null)
      return
    }
    setBranchError(response.error)
  }, [])

  const handleSelectBranch = React.useCallback(async (branchName: string) => {
    if (!projectPath || branchName === currentBranch) {
      setIsOpen(false)
      return
    }

    setPendingBranchName(branchName)
    setBranchError(null)
    setIsOpen(false)

    const requestId = nextRequestId()
    activeOperationRequestIdRef.current = requestId
    const nextStatus = await window.browserShell.projectGit.checkoutBranch({ projectPath, branchName })
    if (activeOperationRequestIdRef.current !== requestId) return
    activeOperationRequestIdRef.current = 0
    setPendingBranchName(null)
    if (nextStatus.success) {
      setStatus(nextStatus)
      return
    }
    handleBranchFailure(branchName, nextStatus)
  }, [currentBranch, handleBranchFailure, nextRequestId, projectPath])

  const openCreateBranch = React.useCallback(() => {
    setNewBranchName('')
    setBranchError(null)
    setIsOpen(false)
    setIsCreateOpen(true)
  }, [])

  const submitCreateBranch = React.useCallback(async () => {
    const branchName = newBranchName.trim()
    if (!projectPath || !branchName || pendingCreateBranchName) return

    setPendingCreateBranchName(branchName)
    setPendingBranchName(branchName)
    setBranchError(null)

    const requestId = nextRequestId()
    activeOperationRequestIdRef.current = requestId
    const nextStatus = await window.browserShell.projectGit.createAndCheckoutBranch({ projectPath, branchName })
    if (activeOperationRequestIdRef.current !== requestId) return
    activeOperationRequestIdRef.current = 0
    setPendingCreateBranchName(null)
    setPendingBranchName(null)

    if (nextStatus.success) {
      setStatus(nextStatus)
      setIsCreateOpen(false)
      setNewBranchName('')
      setBranchError(null)
      return
    }

    handleBranchFailure(branchName, nextStatus)
  }, [handleBranchFailure, newBranchName, nextRequestId, pendingCreateBranchName, projectPath])

  const openCommitFlow = React.useCallback(() => {
    setBranchError(null)
    setCommitError(null)
    setIsCommitModalOpen(true)
  }, [])

  const closeBlockedCheckout = React.useCallback(() => {
    setBlockedCheckout(null)
    setIsCommitModalOpen(false)
    setIsCommitting(false)
    setCommitError(null)
  }, [])

  const commitAndSwitch = React.useCallback(async (
    message: string,
    options: { includeUnstaged: boolean },
  ) => {
    if (!projectPath || !blockedCheckout) return
    setIsCommitting(true)
    setCommitError(null)
    setBranchError(null)

    const requestId = nextRequestId()
    activeOperationRequestIdRef.current = requestId
    const nextStatus = await window.browserShell.projectGit.commitAndCheckoutBranch({
      projectPath,
      branchName: blockedCheckout.branchName,
      message,
      includeUnstaged: options.includeUnstaged,
    })

    if (activeOperationRequestIdRef.current !== requestId) return
    activeOperationRequestIdRef.current = 0
    setIsCommitting(false)
    if (nextStatus.success) {
      setStatus(nextStatus)
      setBlockedCheckout(null)
      setIsCommitModalOpen(false)
      setCommitError(null)
      return
    }
    const blocked = createProjectGitBlockedCheckout(blockedCheckout.branchName, nextStatus)
    if (blocked) {
      setBlockedCheckout(blocked)
      setIsCommitModalOpen(false)
      return
    }
    setCommitError(nextStatus.error)
  }, [blockedCheckout, nextRequestId, projectPath])

  if (!projectPath || !currentBranch) {
    return null
  }

  return (
    <div className="browser-shell-chat-branch" ref={rootRef}>
      <button
        type="button"
        className="browser-shell-chat-branch-trigger"
        onClick={handleToggle}
        aria-expanded={isOpen}
        aria-haspopup="menu"
        title={projectPath}
      >
        <GitBranch size={14} strokeWidth={1.8} />
        <span>{currentBranch}</span>
        <ChevronDown size={13} strokeWidth={1.8} />
      </button>

      {isOpen ? (
        <ProjectGitBranchMenu
          branches={branches}
          classPrefix="browser-shell-chat-branch"
          currentBranch={currentBranch}
          pendingBranchName={pendingBranchName}
          onSelect={handleSelectBranch}
          onCreateBranch={openCreateBranch}
          onClose={() => setIsOpen(false)}
          onRetry={refreshStatus}
        />
      ) : null}

      {branchError && !isCreateOpen ? (
        <div className="browser-shell-chat-branch-error" role="status">
          {branchError}
        </div>
      ) : null}

      {isCreateOpen ? (
        <ProjectGitCreateBranchModal
          branchNames={branchNames}
          classPrefix="browser-shell-chat-branch"
          value={newBranchName}
          error={branchError}
          isCreating={pendingCreateBranchName !== null}
          onChange={setNewBranchName}
          onClose={closeCreateBranch}
          onSubmit={submitCreateBranch}
        />
      ) : null}

      {blockedCheckout && !isCommitModalOpen ? (
        <ProjectGitBlockedCheckoutModal
          branchName={blockedCheckout.branchName}
          classPrefix="browser-shell-chat-branch"
          error={blockedCheckout.error}
          onClose={closeBlockedCheckout}
          onCommitAndSwitch={openCommitFlow}
        />
      ) : null}

      {blockedCheckout && isCommitModalOpen ? (
        <ProjectGitCommitCheckoutModal
          branchName={blockedCheckout.branchName}
          classPrefix="browser-shell-chat-branch"
          error={blockedCheckout.error}
          isCommitting={isCommitting}
          commitError={commitError}
          onClose={closeBlockedCheckout}
          onCommit={commitAndSwitch}
        />
      ) : null}
    </div>
  )
}
