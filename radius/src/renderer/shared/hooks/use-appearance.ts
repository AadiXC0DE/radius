import * as React from 'react'

import {
  type AppearanceSnapshot,
} from '@shared/appearance/contracts'
import type { ThemePreference } from '@shared/settings/contracts'
import { rendererProfilesStore } from '@renderer/features/profiles/state/renderer-profiles-store'
import {
  nextThemePreferenceForToggle,
  rendererAppearanceStore,
  resolveAppearanceSnapshotForMode,
  type AppearanceMode,
  type EffectiveTheme,
} from '@renderer/shared/appearance/renderer-appearance-store'

export {
  nextThemePreferenceForToggle,
  normalizeThemePreference,
  resolveAppearanceSnapshotForMode,
  resolveEffectiveTheme,
  type AppearanceMode,
  type EffectiveTheme,
} from '@renderer/shared/appearance/renderer-appearance-store'

type AppearanceContextValue = {
  appearanceMode: AppearanceMode
  appearanceSnapshot: AppearanceSnapshot
  setThemePreference: (preference: ThemePreference) => Promise<void>
}

const AppearanceContext = React.createContext<AppearanceContextValue | null>(null)

export function AppearanceProvider({
  children,
  mode = 'standard',
}: {
  children: React.ReactNode
  mode?: AppearanceMode
}) {
  const appearanceSnapshot = React.useSyncExternalStore(
    rendererAppearanceStore.subscribe,
    rendererAppearanceStore.getSnapshot,
    rendererAppearanceStore.getSnapshot,
  )
  const resolvedAppearanceSnapshot = React.useMemo(
    () => resolveAppearanceSnapshotForMode(appearanceSnapshot, mode),
    [appearanceSnapshot, mode],
  )

  const value = React.useMemo<AppearanceContextValue>(() => ({
    appearanceMode: mode,
    appearanceSnapshot: resolvedAppearanceSnapshot,
    setThemePreference: rendererAppearanceStore.setThemePreference,
  }), [mode, resolvedAppearanceSnapshot])

  return React.createElement(AppearanceContext.Provider, { value }, children)
}

/**
 * Provider-independent appearance projection for native-shell services and
 * their temporary React transport hooks.
 */
export function useRendererWindowAppearance(): {
  appearanceSnapshot: AppearanceSnapshot
  effectiveTheme: EffectiveTheme
  isDark: boolean
  setThemePreference: (preference: ThemePreference) => Promise<void>
  themePreference: ThemePreference
  toggle: () => void
} {
  const appearanceSnapshot = React.useSyncExternalStore(
    rendererAppearanceStore.subscribe,
    rendererAppearanceStore.getSnapshot,
    rendererAppearanceStore.getSnapshot,
  )
  const profileSnapshot = React.useSyncExternalStore(
    rendererProfilesStore.subscribe,
    rendererProfilesStore.getSnapshot,
    rendererProfilesStore.getSnapshot,
  )
  const appearanceMode: AppearanceMode = profileSnapshot.currentProfile?.offTheRecord === true
    ? 'private'
    : 'standard'
  const resolvedAppearanceSnapshot = React.useMemo(
    () => resolveAppearanceSnapshotForMode(appearanceSnapshot, appearanceMode),
    [appearanceMode, appearanceSnapshot],
  )
  const effectiveTheme = resolvedAppearanceSnapshot.resolvedTheme
  const toggle = React.useCallback(() => {
    if (appearanceMode === 'private') return
    void rendererAppearanceStore.setThemePreference(
      nextThemePreferenceForToggle(effectiveTheme),
    )
  }, [appearanceMode, effectiveTheme])
  return {
    appearanceSnapshot: resolvedAppearanceSnapshot,
    effectiveTheme,
    isDark: effectiveTheme === 'dark',
    setThemePreference: rendererAppearanceStore.setThemePreference,
    themePreference: resolvedAppearanceSnapshot.preference,
    toggle,
  }
}

export function useAppearance(): {
  appearanceSnapshot: AppearanceSnapshot
  effectiveTheme: EffectiveTheme
  isDark: boolean
  setThemePreference: (preference: ThemePreference) => Promise<void>
  themePreference: ThemePreference
  toggle: () => void
} {
  const context = React.useContext(AppearanceContext)
  if (!context) throw new Error('useAppearance must be used within AppearanceProvider')
  const { appearanceMode, appearanceSnapshot, setThemePreference } = context
  const effectiveTheme = appearanceSnapshot.resolvedTheme
  const toggle = React.useCallback(() => {
    if (appearanceMode === 'private') return
    void setThemePreference(nextThemePreferenceForToggle(effectiveTheme))
  }, [appearanceMode, effectiveTheme, setThemePreference])
  return {
    appearanceSnapshot,
    effectiveTheme,
    isDark: effectiveTheme === 'dark',
    setThemePreference,
    themePreference: appearanceSnapshot.preference,
    toggle,
  }
}
