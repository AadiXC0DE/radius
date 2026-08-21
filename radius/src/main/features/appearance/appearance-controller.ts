import { nativeTheme } from 'electron'

import type {
  AppearanceSnapshot,
  ResolvedTheme,
} from '@shared/appearance/contracts'
import type { ThemePreference } from '@shared/settings/contracts'
import {
  getNativeSettingsPreferences,
  updateNativeSettingsPreferences,
} from '@main/features/settings/settings-preferences-store'

type AppearanceListener = (snapshot: AppearanceSnapshot) => void

let initialized = false
let revision = 0
let currentSnapshot: AppearanceSnapshot | null = null
const listeners = new Set<AppearanceListener>()

function resolveCurrentTheme(): ResolvedTheme {
  return nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
}

function commitAppearance(preference: ThemePreference, force = false): AppearanceSnapshot {
  const resolvedTheme = resolveCurrentTheme()
  if (
    !force
    && currentSnapshot?.preference === preference
    && currentSnapshot.resolvedTheme === resolvedTheme
  ) {
    return currentSnapshot
  }
  currentSnapshot = {
    preference,
    resolvedTheme,
    revision: ++revision,
  }
  for (const listener of listeners) listener(currentSnapshot)
  return currentSnapshot
}

function handleNativeThemeUpdated(): void {
  const preference = getNativeSettingsPreferences().themePreference
  if (preference !== 'system') return
  commitAppearance(preference)
}

export function initializeAppearanceController(): AppearanceSnapshot {
  const preference = getNativeSettingsPreferences().themePreference
  nativeTheme.themeSource = preference
  if (!initialized) {
    initialized = true
    nativeTheme.on('updated', handleNativeThemeUpdated)
  }
  return commitAppearance(preference, currentSnapshot === null)
}

export function getAppearanceSnapshot(): AppearanceSnapshot {
  return currentSnapshot ?? initializeAppearanceController()
}

export function setAppearancePreference(preference: ThemePreference): AppearanceSnapshot {
  updateNativeSettingsPreferences({ themePreference: preference })
  nativeTheme.themeSource = preference
  return commitAppearance(preference, true)
}

export function onAppearanceSnapshotChanged(listener: AppearanceListener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
