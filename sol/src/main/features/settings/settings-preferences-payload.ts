import { getPiRuntimeModelOverrides } from '@main/lib/pi/pi-auth'
import { listBuiltinRuntimeManagedAgentRuntimeCatalogs } from '@main/lib/agent-runtime/extensions/builtins'
import { debugHarnessRuntime } from '@main/lib/agent-runtime/harness-debug-log'
import { agentHarnessModelCatalogsFromRuntimeCatalogs } from '@shared/agent-runtime/harness-model-catalog'

import { getNativeSettingsPreferences } from './settings-preferences-store'

export function getSettingsPreferencesPayload(): Record<string, unknown> {
  const preferences = getNativeSettingsPreferences()
  const piRuntimeModelOverrides = getPiRuntimeModelOverrides()
  const preferencesWithRuntimeModels = {
    ...preferences,
    piRuntimeModelOverrides,
  }
  const agentHarnessRuntimeCatalogs = listBuiltinRuntimeManagedAgentRuntimeCatalogs({
    preferences: preferencesWithRuntimeModels,
  })
  debugHarnessRuntime('settings:runtime-catalog-built', {
    providerCount: Object.keys(agentHarnessRuntimeCatalogs).length,
    providers: Object.values(agentHarnessRuntimeCatalogs).map((catalog) => ({
      provider: catalog.provider,
      harnessId: catalog.harnessId,
      defaultModel: catalog.defaultModel,
      modelCount: catalog.models.length,
      chatModes: catalog.chatModes,
    })),
  })
  return {
    ...preferencesWithRuntimeModels,
    agentHarnessRuntimeCatalogs,
    agentHarnessModelCatalogs: agentHarnessModelCatalogsFromRuntimeCatalogs(agentHarnessRuntimeCatalogs),
  }
}
