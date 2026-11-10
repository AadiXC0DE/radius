import * as React from 'react'
import { AlertCircle, LoaderCircle, Play, RotateCcw, X } from 'lucide-react'

import type { NewtabRecentProject } from '@shared/internal-pages/newtab-commands'
import type {
  BrowserShellWorktreeSetupRequest,
  BrowserShellWorktreeSetupSnapshot,
} from '@shared/worktrees/contracts'

interface WorktreeSetupStatusProps {
  automationContext?: BrowserShellWorktreeSetupRequest['automationContext']
  project: NewtabRecentProject | null
}

function statusLabel(status: BrowserShellWorktreeSetupSnapshot['status']): string {
  if (status === 'pending') return 'Setup pending'
  if (status === 'running') return 'Setting up worktree…'
  if (status === 'failed') return 'Setup failed'
  if (status === 'interrupted') return 'Setup interrupted'
  if (status === 'succeeded') return 'Setup complete'
  return 'No setup script'
}

export function WorktreeSetupStatus({ automationContext, project }: WorktreeSetupStatusProps) {
  const [snapshot, setSnapshot] = React.useState<BrowserShellWorktreeSetupSnapshot | null>(null)
  const [isOpen, setIsOpen] = React.useState(false)
  const [actionError, setActionError] = React.useState<string | null>(null)
  const [isRetrying, setIsRetrying] = React.useState(false)
  const workspaceId = project?.workspaceId?.trim() || null
  const projectPath = project?.path?.trim() || null
  const status = snapshot?.status ?? project?.setupStatus ?? 'not-configured'

  const request = React.useMemo<BrowserShellWorktreeSetupRequest | null>(() => {
    if (!workspaceId && !projectPath) return null
    return {
      ...(workspaceId ? { workspaceId } : {}),
      ...(projectPath ? { rootPath: projectPath } : {}),
      ...(automationContext ? { automationContext } : {}),
    }
  }, [automationContext, projectPath, workspaceId])

  const loadSnapshot = React.useCallback(async () => {
    if (!request) return
    try {
      const response = await window.browserShell.worktrees.getSetup(request)
      if (response.success) {
        setSnapshot(response.snapshot)
        setActionError(null)
      } else {
        setActionError(response.error)
      }
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not load worktree setup.')
    }
  }, [request])

  React.useEffect(() => {
    setSnapshot(null)
    setActionError(null)
    setIsOpen(false)
  }, [projectPath, workspaceId])

  React.useEffect(() => {
    if (!request || (!isOpen && status !== 'running')) return undefined
    void loadSnapshot()
    if (status !== 'running') return undefined
    const timer = window.setInterval(() => void loadSnapshot(), 500)
    return () => window.clearInterval(timer)
  }, [isOpen, loadSnapshot, request, status])

  const handleRetry = React.useCallback(async () => {
    if (!request || isRetrying) return
    setIsRetrying(true)
    setActionError(null)
    try {
      const response = await window.browserShell.worktrees.runSetup(request)
      if (!response.success) {
        setActionError(response.error)
        return
      }
      setSnapshot(response.snapshot)
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not start worktree setup.')
    } finally {
      setIsRetrying(false)
    }
  }, [isRetrying, request])

  if (!project || project.kind !== 'worktree') return null
  if (status === 'not-configured' || status === 'succeeded') return null

  const isRunning = status === 'running'
  const Icon = isRunning ? LoaderCircle : status === 'pending' ? Play : AlertCircle

  return (
    <>
      <button
        type="button"
        className={`newtab-worktree-setup-status is-${status}`}
        onClick={() => {
          setIsOpen(true)
          void loadSnapshot()
        }}
      >
        <Icon size={14} strokeWidth={1.9} className={isRunning ? 'is-spinning' : undefined} />
        <span>{statusLabel(status)}</span>
      </button>

      {isOpen ? (
        <div className="newtab-worktree-setup-modal-backdrop" role="presentation">
          <section
            aria-label="Worktree setup"
            aria-modal="true"
            className="newtab-worktree-setup-modal"
            role="dialog"
          >
            <header className="newtab-worktree-setup-modal-header">
              <div>
                <h2>Worktree setup</h2>
                <p className={`is-${status}`}>
                  <Icon size={14} strokeWidth={1.9} className={isRunning ? 'is-spinning' : undefined} />
                  <span>{statusLabel(status)}</span>
                </p>
              </div>
              <button
                type="button"
                aria-label="Close setup logs"
                className="newtab-worktree-setup-modal-close"
                onClick={() => setIsOpen(false)}
              >
                <X size={17} strokeWidth={1.8} />
              </button>
            </header>

            <pre className="newtab-worktree-setup-log">
              {snapshot?.output || (isRunning ? 'Waiting for setup output…' : 'No setup output was captured.')}
            </pre>

            {actionError ? <p className="newtab-worktree-setup-error">{actionError}</p> : null}

            <footer className="newtab-worktree-setup-modal-actions">
              <button
                type="button"
                className="newtab-worktree-setup-secondary"
                onClick={() => setIsOpen(false)}
              >
                Close
              </button>
              {status === 'pending' || status === 'failed' || status === 'interrupted' ? (
                <button
                  type="button"
                  className="newtab-worktree-setup-primary"
                  disabled={isRetrying}
                  onClick={() => void handleRetry()}
                >
                  {status === 'pending'
                    ? <Play size={14} strokeWidth={1.9} />
                    : <RotateCcw size={14} strokeWidth={1.9} />}
                  {isRetrying ? 'Starting…' : status === 'pending' ? 'Start setup' : 'Retry setup'}
                </button>
              ) : null}
            </footer>
          </section>
        </div>
      ) : null}
    </>
  )
}
