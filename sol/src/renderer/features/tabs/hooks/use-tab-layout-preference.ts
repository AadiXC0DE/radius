import { useEffect, useState } from 'react'

import type { TabLayoutPreference } from '@shared/settings/contracts'

const DEFAULT_TAB_LAYOUT: TabLayoutPreference = 'top-of-window'

function parseTabLayout(value: unknown): TabLayoutPreference {
  return value === 'sidebar' ? 'sidebar' : 'top-of-window'
}

/**
 * Subscribes to the native settings preference store via the
 * `getSettingsPreferences` / `onSettingsPreferencesUpdated` IPC pair so
 * the chrome can re-flow the moment the user toggles the layout from the
 * Settings → Tabs pane (no window relaunch required).
 */
export function useTabLayoutPreference(): TabLayoutPreference {
  const [layout, setLayout] = useState<TabLayoutPreference>(DEFAULT_TAB_LAYOUT)

  useEffect(() => {
    let cancelled = false
    void window.browserShell
      .getSettingsPreferences()
      .then((preferences) => {
        if (cancelled) return
        setLayout(parseTabLayout(preferences?.tabLayout))
      })
      .catch(() => {
        if (cancelled) return
        setLayout(DEFAULT_TAB_LAYOUT)
      })
    const unsubscribe = window.browserShell.onSettingsPreferencesUpdated((preferences) => {
      setLayout(parseTabLayout(preferences?.tabLayout))
    })
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  return layout
}
