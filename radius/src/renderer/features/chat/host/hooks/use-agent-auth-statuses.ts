import * as React from 'react'

import { useLatestRef } from '@renderer/shared/hooks/use-latest-ref'
import type { BrowserShellAgentAuthStatuses } from '@shared/agent-auth/contracts'
import { settingsPreferencesStore } from '@renderer/features/settings/state/settings-preferences-store'

function authSettingsSignature(): string {
  const snapshot = settingsPreferencesStore.getSnapshot()
  return JSON.stringify([
    snapshot.agentHarnessRuntimeCatalogs,
    snapshot.preferences.agentHarnessActiveSetupLanes,
  ])
}

/**
 * Subscribe to the host's agent-auth status feed.
 *
 * Owns:
 *   - Initial fetch via `window.browserShell.getAgentAuthStatuses()`.
 *   - Live subscription via `window.browserShell.onAgentAuthChanged(...)`.
 *   - Revalidation when catalog/setup settings change or the window regains focus.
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
  const requestVersionRef = React.useRef(0)

  const refresh = React.useCallback(() => {
    const version = ++requestVersionRef.current
    void window.browserShell.getAgentAuthStatuses()
      .then((nextStatuses) => {
        if (version === requestVersionRef.current) setStatuses(nextStatuses)
      })
      // A failed probe is not an account disconnect. Keep the last status.
      .catch(() => {})
  }, [])

  React.useEffect(() => {
    const unsubscribeAuth = window.browserShell.onAgentAuthChanged((nextStatuses) => {
      // An older startup read must not overwrite a newer auth notification.
      requestVersionRef.current += 1
      setStatuses(nextStatuses)
      onChangeRef.current?.(nextStatuses)
    })
    let previousSignature = authSettingsSignature()
    const unsubscribeSettings = settingsPreferencesStore.subscribe(() => {
      const signature = authSettingsSignature()
      if (signature === previousSignature) return
      previousSignature = signature
      // Discovery/config changes can recover a harness after its initial
      // auth probe failed, without emitting another auth-change event.
      refresh()
    })
    window.addEventListener('focus', refresh)
    refresh()
    return () => {
      requestVersionRef.current += 1
      unsubscribeAuth()
      unsubscribeSettings()
      window.removeEventListener('focus', refresh)
    }
  }, [onChangeRef, refresh])

  return { statuses, refresh }
}
