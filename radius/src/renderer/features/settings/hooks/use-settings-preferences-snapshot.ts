import * as React from 'react'

import {
  settingsPreferencesStore,
  type SettingsPreferencesSnapshot,
} from '../state/settings-preferences-store'

export function useSettingsPreferencesSnapshot(): SettingsPreferencesSnapshot {
  return React.useSyncExternalStore(
    settingsPreferencesStore.subscribe,
    settingsPreferencesStore.getSnapshot,
    settingsPreferencesStore.getSnapshot,
  )
}
