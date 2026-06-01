import { useEffect, useState } from 'react'

import {
  DEFAULT_DEVTOOLS_MODE_PREFERENCE,
  parseDevToolsModePreference,
  type BrowserShellDevToolsModePreference,
} from '@renderer/features/contentview/lib/devtools-mode'

export function useDevToolsModePreference(): BrowserShellDevToolsModePreference {
  const [mode, setMode] = useState<BrowserShellDevToolsModePreference>(DEFAULT_DEVTOOLS_MODE_PREFERENCE)

  useEffect(() => {
    let cancelled = false
    void window.browserShell
      .getSettingsPreferences()
      .then((preferences) => {
        if (!cancelled) {
          setMode(parseDevToolsModePreference(preferences?.devToolsMode))
        }
      })
      .catch(() => {
        if (!cancelled) {
          setMode(DEFAULT_DEVTOOLS_MODE_PREFERENCE)
        }
      })

    const unsubscribe = window.browserShell.onSettingsPreferencesUpdated((preferences) => {
      setMode(parseDevToolsModePreference(preferences?.devToolsMode))
    })

    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  return mode
}
