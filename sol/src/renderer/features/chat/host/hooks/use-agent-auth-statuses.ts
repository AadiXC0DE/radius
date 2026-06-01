import * as React from 'react'

import { useLatestRef } from '@renderer/shared/hooks/use-latest-ref'
import type { BrowserShellAgentAuthStatuses } from '@shared/agent-auth/contracts'

/**
 * Subscribe to the host's agent-auth status feed.
 *
 * Owns:
 *   - Initial fetch via `window.browserShell.getAgentAuthStatuses()`.
 *   - Live subscription via `window.browserShell.onAgentAuthChanged(...)`.
 *   - The `onChange` callback (e.g. clear an auth-fallback banner once
 *     `inspector.connected` flips back to `true`).
 *
 * The returned `refresh` is stable so callers can pass it as an
 * `onBeforeOpen` handler on provider dropdowns without re-subscribing.
 */
export function useAgentAuthStatuses(options?: {
  onChange?: (statuses: BrowserShellAgentAuthStatuses) => void
}): {
  statuses: BrowserShellAgentAuthStatuses | null
  refresh: () => void
} {
  const [statuses, setStatuses] = React.useState<BrowserShellAgentAuthStatuses | null>(null)
  const onChangeRef = useLatestRef(options?.onChange)

  const refresh = React.useCallback(() => {
    void window.browserShell.getAgentAuthStatuses()
      .then(setStatuses)
      .catch(() => {
        setStatuses(null)
      })
  }, [])

  React.useEffect(() => {
    refresh()
    return window.browserShell.onAgentAuthChanged((nextStatuses) => {
      setStatuses(nextStatuses)
      onChangeRef.current?.(nextStatuses)
    })
  }, [onChangeRef, refresh])

  return { statuses, refresh }
}
