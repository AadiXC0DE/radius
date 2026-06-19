import { getPiRuntimeModelOverrides } from '@main/lib/pi/pi-auth'

import { getNativeSettingsPreferences } from './settings-preferences-store'

export function getSettingsPreferencesPayload(): Record<string, unknown> {
  return {
    ...getNativeSettingsPreferences(),
    piRuntimeModelOverrides: getPiRuntimeModelOverrides(),
  }
}
