import * as React from 'react'
import { X } from 'lucide-react'

interface DeleteWorktreeModalProps {
  worktreeLabel: string
  error: string | null
  isDeleting: boolean
  onClose: () => void
  onConfirm: () => void
}

export function DeleteWorktreeModal({
  worktreeLabel,
  error,
  isDeleting,
  onClose,
  onConfirm,
}: DeleteWorktreeModalProps) {
  const confirmRef = React.useRef<HTMLButtonElement | null>(null)

  React.useEffect(() => {
    confirmRef.current?.focus()
  }, [])

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isDeleting) onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [isDeleting, onClose])

  return (
    <div className="create-worktree-modal-backdrop" role="presentation">
      <div
        className="create-worktree-modal"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="delete-worktree-modal-title"
        aria-describedby="delete-worktree-modal-description"
      >
        <div className="create-worktree-modal-header">
          <div className="create-worktree-modal-copy">
            <h2 id="delete-worktree-modal-title">Delete worktree?</h2>
            <p id="delete-worktree-modal-description" className="create-worktree-modal-description">
              {`This permanently removes the worktree “${worktreeLabel}” and its files from disk, including any uncommitted changes. This cannot be undone.`}
            </p>
          </div>
          <button
            type="button"
            className="create-worktree-modal-close"
            onClick={onClose}
            aria-label="Close"
            disabled={isDeleting}
          >
            <X size={16} strokeWidth={1.8} />
          </button>
        </div>
        {error ? <div className="create-worktree-modal-error">{error}</div> : null}
        <div className="create-worktree-modal-actions">
          <button
            type="button"
            className="create-worktree-modal-secondary"
            onClick={onClose}
            disabled={isDeleting}
          >
            Cancel
          </button>
          <button
            ref={confirmRef}
            type="button"
            className="create-worktree-modal-danger"
            disabled={isDeleting}
            onClick={onConfirm}
          >
            {isDeleting ? 'Deleting...' : 'Delete'}
          </button>
        </div>
      </div>
    </div>
  )
}
