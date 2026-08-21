import * as React from 'react'

import {
  parseAppearanceSnapshot,
  type AppearanceSnapshot,
  type ResolvedTheme,
} from '@shared/appearance/contracts'
import type { ThemePreference } from '@shared/settings/contracts'

const PREFERS_DARK_QUERY = '(prefers-color-scheme: dark)'
const DEFAULT_THEME_PREFERENCE: ThemePreference = 'system'

export type EffectiveTheme = ResolvedTheme

export type UseAppearanceOptions = {
  forceTheme?: EffectiveTheme
}

type AppearanceContextValue = {
  appearanceSnapshot: AppearanceSnapshot
  setThemePreference: (preference: ThemePreference) => Promise<void>
}

const AppearanceContext = React.createContext<AppearanceContextValue | null>(null)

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

function prefersDark(): boolean {
  return typeof window !== 'undefined' && window.matchMedia(PREFERS_DARK_QUERY).matches
}

function appearanceSnapshotFromPreferences(preferences: Record<string, unknown> | null): AppearanceSnapshot {
  const parsed = parseAppearanceSnapshot(preferences?.appearanceSnapshot)
  if (parsed) return parsed
  const preference = normalizeThemePreference(preferences?.themePreference)
  return {
    preference,
    resolvedTheme: resolveEffectiveTheme(preference, prefersDark()),
    revision: 0,
  }
}

function readInitialAppearanceSnapshot(): AppearanceSnapshot {
  try {
    return appearanceSnapshotFromPreferences(window.browserShell.getSettingsPreferencesSync())
  } catch {
    return appearanceSnapshotFromPreferences(null)
  }
}

function applyDocumentAppearance(snapshot: AppearanceSnapshot, switching: boolean): void {
  const root = document.documentElement
  root.classList.toggle('dark', snapshot.resolvedTheme === 'dark')
  root.setAttribute('data-theme', snapshot.resolvedTheme)
  root.setAttribute('data-theme-preference', snapshot.preference)
  root.setAttribute('data-appearance-revision', String(snapshot.revision))
  if (!switching) return
  root.setAttribute('data-theme-switching', 'true')
  const revision = snapshot.revision
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      if (root.getAttribute('data-appearance-revision') === String(revision)) {
        root.removeAttribute('data-theme-switching')
      }
    })
  })
}

export function AppearanceProvider({ children }: { children: React.ReactNode }) {
  const [appearanceSnapshot, setAppearanceSnapshot] = React.useState(readInitialAppearanceSnapshot)
  const snapshotRef = React.useRef(appearanceSnapshot)

  const applySnapshot = React.useCallback((next: AppearanceSnapshot) => {
    if (next.revision < snapshotRef.current.revision) return
    const switching = next.resolvedTheme !== snapshotRef.current.resolvedTheme
    snapshotRef.current = next
    applyDocumentAppearance(next, switching)
    setAppearanceSnapshot(next)
  }, [])

  React.useLayoutEffect(() => {
    applyDocumentAppearance(appearanceSnapshot, false)
  }, [appearanceSnapshot])

  React.useEffect(() => {
    let cancelled = false
    void window.browserShell
      .getSettingsPreferences()
      .then((preferences) => {
        if (!cancelled) applySnapshot(appearanceSnapshotFromPreferences(preferences))
      })
      .catch(() => {})

    const unsubscribe = window.browserShell.onSettingsPreferencesUpdated((preferences) => {
      applySnapshot(appearanceSnapshotFromPreferences(preferences))
    })
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [applySnapshot])

  const setThemePreference = React.useCallback(async (preference: ThemePreference) => {
    try {
      const preferences = await window.browserShell.updateSettingsPreferences({ themePreference: preference })
      applySnapshot(appearanceSnapshotFromPreferences(preferences))
    } catch (error) {
      console.warn('[browser-shell] failed to update theme preference', error)
      const preferences = await window.browserShell.getSettingsPreferences().catch(() => null)
      applySnapshot(appearanceSnapshotFromPreferences(preferences))
    }
  }, [applySnapshot])

  const value = React.useMemo<AppearanceContextValue>(() => ({
    appearanceSnapshot,
    setThemePreference,
  }), [appearanceSnapshot, setThemePreference])

  return React.createElement(AppearanceContext.Provider, { value }, children)
}

export function useAppearance(options: UseAppearanceOptions = {}): {
  appearanceSnapshot: AppearanceSnapshot
  effectiveTheme: EffectiveTheme
  isDark: boolean
  setThemePreference: (preference: ThemePreference) => Promise<void>
  themePreference: ThemePreference
  toggle: () => void
} {
  const context = React.useContext(AppearanceContext)
  if (!context) throw new Error('useAppearance must be used within AppearanceProvider')
  const { appearanceSnapshot, setThemePreference } = context
  const effectiveTheme = resolveEffectiveUiTheme(
    appearanceSnapshot.resolvedTheme,
    options.forceTheme,
  )
  const toggle = React.useCallback(() => {
    void setThemePreference(nextThemePreferenceForToggle(effectiveTheme))
  }, [effectiveTheme, setThemePreference])
  return {
    appearanceSnapshot,
    effectiveTheme,
    isDark: effectiveTheme === 'dark',
    setThemePreference,
    themePreference: appearanceSnapshot.preference,
    toggle,
  }
}
