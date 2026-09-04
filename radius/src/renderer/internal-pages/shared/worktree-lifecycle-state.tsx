import { LoaderCircle, TriangleAlert } from 'lucide-react'

type WorktreeLifecycleStateProps = {
  error?: string | null
  label: string
  onClose: () => void
  status: 'creating' | 'failed'
}

export function WorktreeLifecycleState({
  error,
  label,
  onClose,
  status,
}: WorktreeLifecycleStateProps) {
  const creating = status === 'creating'

  return (
    <div className="newtab-worktree-lifecycle" role="status" aria-live="polite">
      <span className="newtab-worktree-lifecycle-icon" aria-hidden="true">
        {creating ? (
          <LoaderCircle size={20} strokeWidth={1.8} />
        ) : (
          <TriangleAlert size={20} strokeWidth={1.8} />
        )}
      </span>
      <span className="newtab-worktree-lifecycle-copy">
        <strong>{creating ? `Preparing ${label}` : `Couldn’t create ${label}`}</strong>
        <span>
          {creating
            ? 'Setting up your isolated workspace. You can start as soon as it’s ready.'
            : error ?? 'This worktree isn’t ready to use. Close this group and try creating it again.'}
        </span>
        {!creating ? (
          <button
            type="button"
            className="newtab-worktree-lifecycle-action"
            onClick={onClose}
          >
            Close group
          </button>
        ) : null}
      </span>
    </div>
  )
}
