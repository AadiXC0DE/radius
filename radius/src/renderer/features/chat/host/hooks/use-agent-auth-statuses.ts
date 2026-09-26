import * as React from 'react'

import { useLatestRef } from '@renderer/shared/hooks/use-latest-ref'
import type { BrowserShellAgentAuthStatuses } from '@shared/agent-auth/contracts'
import { rendererAgentAuthStatusStore } from '../renderer-agent-auth-status-store'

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
  const onChangeRef = useLatestRef(options?.onChange)
  const snapshot = React.useSyncExternalStore(
    rendererAgentAuthStatusStore.subscribe,
    rendererAgentAuthStatusStore.getSnapshot,
    rendererAgentAuthStatusStore.getSnapshot,
  )

  React.useEffect(() => {
    rendererAgentAuthStatusStore.start()
    return rendererAgentAuthStatusStore.subscribeChanged((statuses) => {
      onChangeRef.current?.(statuses)
    })
  }, [onChangeRef])

  return {
    statuses: snapshot.statuses,
    refresh: rendererAgentAuthStatusStore.refresh,
  }
}
