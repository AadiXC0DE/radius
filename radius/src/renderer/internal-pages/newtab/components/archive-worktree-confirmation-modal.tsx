import * as React from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'

interface WorktreeConfirmationModalProps {
  title: string
  description: React.ReactNode
  confirmLabel: string
  destructive?: boolean
  onCancel: () => void
  onConfirm: () => void
}

function WorktreeConfirmationModal({
  title,
  description,
  confirmLabel,
  destructive = false,
  onCancel,
  onConfirm,
}: WorktreeConfirmationModalProps) {
  const cancelButtonRef = React.useRef<HTMLButtonElement | null>(null)
  const titleId = React.useId()
  const descriptionId = React.useId()

  React.useEffect(() => {
    cancelButtonRef.current?.focus()
  }, [])

  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancel()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [onCancel])

  const modal = (
    <div
      className="newtab-worktree-archive-modal-backdrop"
      role="presentation"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onCancel()
      }}
    >
      <div
        className="newtab-worktree-archive-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
      >
        <div className="newtab-worktree-archive-modal-header">
          <h2 id={titleId}>{title}</h2>
          <button
            type="button"
            className="newtab-worktree-archive-modal-close"
            aria-label="Close"
            onClick={onCancel}
          >
            <X size={16} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>
        <p id={descriptionId} className="newtab-worktree-archive-modal-description">
          {description}
        </p>
        <div className="newtab-worktree-archive-modal-actions">
          <button
            ref={cancelButtonRef}
            type="button"
            className="newtab-worktree-archive-modal-secondary"
            onClick={onCancel}
          >
            Cancel
          </button>
          <button
            type="button"
            className={`newtab-worktree-archive-modal-primary${destructive ? ' is-destructive' : ''}`}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )

  if (typeof document === 'undefined') return modal
  return createPortal(modal, document.body)
}

interface ArchiveWorktreeConfirmationModalProps {
  worktreeName: string
  onCancel: () => void
  onConfirm: () => void
}

export function ArchiveWorktreeConfirmationModal({
  worktreeName,
  onCancel,
  onConfirm,
}: ArchiveWorktreeConfirmationModalProps) {
  return (
    <WorktreeConfirmationModal
      title="Archive worktree?"
      description={(
        <>
          Archive “{worktreeName}” to history? You can restore it later. Permanent worktrees
          stay on disk; temporary session worktrees are safely snapshotted.
        </>
      )}
      confirmLabel="Archive"
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  )
}

export function DeleteArchivedWorktreeConfirmationModal({
  worktreeName,
  onCancel,
  onConfirm,
}: ArchiveWorktreeConfirmationModalProps) {
  return (
    <WorktreeConfirmationModal
      title="Delete archived worktree?"
      description={(
        <>
          Permanently delete “{worktreeName}”? This removes its worktree or saved snapshot
          and cannot be undone.
        </>
      )}
      confirmLabel="Delete"
      destructive
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  )
}
