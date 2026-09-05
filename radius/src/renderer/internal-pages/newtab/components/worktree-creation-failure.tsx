import * as React from 'react'

type WorktreeCreationFailureProps = {
  name: string
  error: string | null
  workspaceId: string
  onAction: (payload: { action: 'show-error'; workspaceId: string }) => void
}

// The page only requests presentation. AppKit owns the modal, focus, error
// selection/copy, and buttons above the native contentview.
export function WorktreeCreationFailure({ name, error, workspaceId, onAction }: WorktreeCreationFailureProps) {
  const actionRef = React.useRef(onAction)
  actionRef.current = onAction
  React.useEffect(() => {
    let cancelled = false
    queueMicrotask(() => {
      if (!cancelled && workspaceId) actionRef.current({ action: 'show-error', workspaceId })
    })
    return () => { cancelled = true }
  }, [workspaceId, error])

  return (
    <div className="newtab-worktree-error" role="alert">
      <strong>{`Couldn’t create ${name}.`}</strong>
      <button type="button" className="worktree-failure-details" onClick={() => onAction({ action: 'show-error', workspaceId })}>
        View error
      </button>
    </div>
  )
}
