import { app } from 'electron'

import {
  getNativeSettingsPreferences,
  type NativeSettingsPreferences,
} from './settings-preferences-store'

/**
 * Launch-and-runtime feature gates, resolved main-process-side so both the
 * native bridges and the renderer (via the settings-preferences payload)
 * agree on a single answer.
 *
 * Resolution order for each gate:
 *   1. `RADIUS_FEATURE_*` env override ('1' forces on, '0' forces off)
 *   2. explicit user preference persisted in settings-preferences.json
 *   3. build-type default (on in dev, off in packaged builds)
 */
function resolveGate(
  envValue: string | undefined,
  storedPreference: boolean | null,
): boolean {
  if (envValue === '1') return true
  if (envValue === '0') return false
  if (typeof storedPreference === 'boolean') return storedPreference
  return !app.isPackaged
}

/**
 * Gates the focus-mode native tabs sidebar overlay: the left-edge hover
 * hot zone and the tab-search shortcut that summon the native AppKit
 * sidebar panel while the React sidebar is collapsed (Cmd+S focus mode).
 * When off, Cmd+S still collapses/expands the sidebar; only the native
 * overlay stays dormant.
 */
export function isFocusModeTabsOverlayEnabled(
  preferences: NativeSettingsPreferences = getNativeSettingsPreferences(),
): boolean {
  return resolveGate(
    process.env.RADIUS_FEATURE_FOCUS_MODE_TABS_OVERLAY,
    preferences.focusModeTabsOverlay,
  )
}
