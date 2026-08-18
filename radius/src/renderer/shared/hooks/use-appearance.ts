import * as React from 'react'

import type { ThemePreference } from '@shared/settings/contracts'

const PREFERS_DARK_QUERY = '(prefers-color-scheme: dark)'
const DEFAULT_THEME_PREFERENCE: ThemePreference = 'system'

export type EffectiveTheme = 'light' | 'dark'

export type UseAppearanceOptions = {
  /**
   * Forces the rendered UI theme without changing the persisted preference.
   * Private browsing uses this so Radius chrome/internal pages stay dark even
   * when the user's app preference or system appearance resolves to light.
   */
  forceTheme?: EffectiveTheme
}

export function normalizeThemePreference(value: unknown): ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system'
    ? value
    : DEFAULT_THEME_PREFERENCE
}

export function resolveEffectiveTheme(
  preference: ThemePreference,
  prefersDark: boolean,
): EffectiveTheme {
  if (preference === 'dark') return 'dark'
  if (preference === 'light') return 'light'
  return prefersDark ? 'dark' : 'light'
}

export function nextThemePreferenceForToggle(effectiveTheme: EffectiveTheme): ThemePreference {
  return effectiveTheme === 'dark' ? 'light' : 'dark'
}

export function resolveEffectiveUiTheme(
  effectiveTheme: EffectiveTheme,
  forceTheme?: EffectiveTheme,
): EffectiveTheme {
  return forceTheme ?? effectiveTheme
}

function subscribePrefersColorScheme(notify: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const media = window.matchMedia(PREFERS_DARK_QUERY)
  media.addEventListener('change', notify)
  return () => media.removeEventListener('change', notify)
}

function getPrefersDarkSnapshot(): boolean {
  if (typeof window === 'undefined') return false
  return window.matchMedia(PREFERS_DARK_QUERY).matches
}

function getServerSnapshot(): boolean {
  return false
}

export function useAppearance(options: UseAppearanceOptions = {}): {
  effectiveTheme: EffectiveTheme
  isDark: boolean
  setThemePreference: (preference: ThemePreference) => Promise<void>
  themePreference: ThemePreference
  toggle: () => void
} {
  const prefersDark = React.useSyncExternalStore(
    subscribePrefersColorScheme,
    getPrefersDarkSnapshot,
    getServerSnapshot,
  )
  const [themePreference, setThemePreferenceState] =
    React.useState<ThemePreference>(DEFAULT_THEME_PREFERENCE)
  const resolvedTheme = resolveEffectiveTheme(themePreference, prefersDark)
  const effectiveTheme = resolveEffectiveUiTheme(resolvedTheme, options.forceTheme)
  const isDark = effectiveTheme === 'dark'

  React.useEffect(() => {
    let cancelled = false

    void window.browserShell
      .getSettingsPreferences()
      .then((preferences) => {
        if (cancelled) return
        setThemePreferenceState(normalizeThemePreference(preferences?.themePreference))
      })
      .catch(() => {
        if (cancelled) return
        setThemePreferenceState(DEFAULT_THEME_PREFERENCE)
      })

    const unsubscribe = window.browserShell.onSettingsPreferencesUpdated((preferences) => {
      setThemePreferenceState(normalizeThemePreference(preferences?.themePreference))
    })

    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  React.useEffect(() => {
    const root = document.documentElement
    root.classList.toggle('dark', isDark)
    root.setAttribute('data-theme', effectiveTheme)
    root.setAttribute('data-theme-preference', themePreference)
  }, [effectiveTheme, isDark, themePreference])

  const setThemePreference = React.useCallback(async (preference: ThemePreference) => {
    setThemePreferenceState(preference)
    try {
      const preferences = await window.browserShell.updateSettingsPreferences({
        themePreference: preference,
      })
      setThemePreferenceState(normalizeThemePreference(preferences?.themePreference))
    } catch (error) {
      console.warn('[browser-shell] failed to update theme preference', error)
      const preferences = await window.browserShell.getSettingsPreferences().catch(() => null)
      setThemePreferenceState(normalizeThemePreference(preferences?.themePreference))
    }
  }, [])

  const toggle = React.useCallback(() => {
    void setThemePreference(nextThemePreferenceForToggle(effectiveTheme))
  }, [effectiveTheme, setThemePreference])

  return {
    effectiveTheme,
    isDark,
    setThemePreference,
    themePreference,
    toggle,
  }
}
