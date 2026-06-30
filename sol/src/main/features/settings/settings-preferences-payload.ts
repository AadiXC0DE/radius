import { getPiRuntimeModelOverrides } from '@main/lib/pi/pi-auth'
import { listBuiltinRuntimeManagedAgentModelCatalogs } from '@main/lib/agent-runtime/extensions/builtins'

import { getNativeSettingsPreferences } from './settings-preferences-store'

export function getSettingsPreferencesPayload(): Record<string, unknown> {
  const preferences = getNativeSettingsPreferences()
  const piRuntimeModelOverrides = getPiRuntimeModelOverrides()
  const preferencesWithRuntimeModels = {
    ...preferences,
    piRuntimeModelOverrides,
  }
  return {
    ...preferencesWithRuntimeModels,
    agentHarnessModelCatalogs: listBuiltinRuntimeManagedAgentModelCatalogs({
      preferences: preferencesWithRuntimeModels,
    }),
  }
}
