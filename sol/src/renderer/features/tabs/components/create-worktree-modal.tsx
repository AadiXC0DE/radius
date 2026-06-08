import * as React from 'react'
import { X } from 'lucide-react'

interface CreateWorktreeModalProps {
  defaultName: string
  error: string | null
  isCreating: boolean
  onClose: () => void
  onSubmit: (name: string) => void
}

export function CreateWorktreeModal({
  defaultName,
  error,
  isCreating,
  onClose,
  onSubmit,
}: CreateWorktreeModalProps) {
  const inputRef = React.useRef<HTMLInputElement | null>(null)
  const [name, setName] = React.useState(defaultName)
  const canSubmit = name.trim().length > 0 && !isCreating

  React.useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isCreating) onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [isCreating, onClose])

  return (
    <div className="create-worktree-modal-backdrop" role="presentation">
      <div
        className="create-worktree-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-worktree-modal-title"
        aria-describedby="create-worktree-modal-description"
      >
        <div className="create-worktree-modal-header">
          <div className="create-worktree-modal-copy">
            <h2 id="create-worktree-modal-title">Create worktree and save as a project</h2>
            <p id="create-worktree-modal-description" className="create-worktree-modal-description">
              Create a new git worktree from HEAD, add it as a project, and keep it until you remove it
            </p>
          </div>
          <button
            type="button"
            className="create-worktree-modal-close"
            onClick={onClose}
            aria-label="Close"
            disabled={isCreating}
          >
            <X size={16} strokeWidth={1.8} />
          </button>
        </div>
        <input
          id="create-worktree-modal-name"
          ref={inputRef}
          aria-label="Worktree name"
          className="create-worktree-modal-input"
          value={name}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && canSubmit) {
              event.preventDefault()
              onSubmit(name)
            }
          }}
          disabled={isCreating}
          spellCheck={false}
        />
        {error ? <div className="create-worktree-modal-error">{error}</div> : null}
        <div className="create-worktree-modal-actions">
          <button
            type="button"
            className="create-worktree-modal-secondary"
            onClick={onClose}
            disabled={isCreating}
          >
            Cancel
          </button>
          <button
            type="button"
            className="create-worktree-modal-primary"
            disabled={!canSubmit}
            onClick={() => onSubmit(name)}
          >
            {isCreating ? 'Creating...' : 'Create'}
          </button>
        </div>
      </div>
    </div>
  )
}
