import { useEffect, useState } from 'react'

/**
 * Subscribes to the resolved `focusModeTabsOverlayEnabled` feature gate
 * from the settings-preferences payload (main resolves env override +
 * stored preference + build default in feature-gates.ts). Starts `false`
 * so the native overlay entry points stay dormant until hydration
 * confirms the gate is on.
 */
export function useFocusModeTabsOverlayGate(): boolean {
  const [enabled, setEnabled] = useState(false)

  useEffect(() => {
    let cancelled = false
    void window.browserShell
      .getSettingsPreferences()
      .then((preferences) => {
        if (cancelled) return
        setEnabled(preferences?.focusModeTabsOverlayEnabled === true)
      })
      .catch(() => {
        if (cancelled) return
        setEnabled(false)
      })
    const unsubscribe = window.browserShell.onSettingsPreferencesUpdated((preferences) => {
      setEnabled(preferences?.focusModeTabsOverlayEnabled === true)
    })
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  return enabled
}
