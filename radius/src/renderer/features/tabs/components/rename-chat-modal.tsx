import * as React from 'react'
import { X } from 'lucide-react'

interface RenameChatModalProps {
  defaultName: string
  onClose: () => void
  onSubmit: (name: string) => void
}

/**
 * Rename dialog for a chat tab. Mirrors the worktree create/delete modals'
 * chrome (shared `create-worktree-modal-*` classes) so the surface stays
 * visually consistent. The rename is a local state mutation that can't fail, so
 * there's no busy/error state — submit commits and closes.
 */
export function RenameChatModal({
  defaultName,
  onClose,
  onSubmit,
}: RenameChatModalProps) {
  const inputRef = React.useRef<HTMLInputElement | null>(null)
  const [name, setName] = React.useState(defaultName)
  const canSubmit = name.trim().length > 0

  React.useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return (
    <div className="create-worktree-modal-backdrop" role="presentation">
      <div
        className="create-worktree-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rename-chat-modal-title"
        aria-describedby="rename-chat-modal-description"
      >
        <div className="create-worktree-modal-header">
          <div className="create-worktree-modal-copy">
            <h2 id="rename-chat-modal-title">Rename chat</h2>
            <p id="rename-chat-modal-description" className="create-worktree-modal-description">
              Keep it short and recognizable
            </p>
          </div>
          <button
            type="button"
            className="create-worktree-modal-close"
            onClick={onClose}
            aria-label="Close"
          >
            <X size={16} strokeWidth={1.8} />
          </button>
        </div>
        <input
          id="rename-chat-modal-name"
          ref={inputRef}
          aria-label="Chat name"
          className="create-worktree-modal-input"
          value={name}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && canSubmit) {
              event.preventDefault()
              onSubmit(name)
            }
          }}
          spellCheck={false}
        />
        <div className="create-worktree-modal-actions">
          <button
            type="button"
            className="create-worktree-modal-secondary"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="create-worktree-modal-primary"
            disabled={!canSubmit}
            onClick={() => onSubmit(name)}
          >
            Rename
          </button>
        </div>
      </div>
    </div>
  )
}
