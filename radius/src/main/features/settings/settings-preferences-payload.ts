import { getPiRuntimeModelOverrides } from '@main/lib/pi/pi-auth'
import { listRuntimeManagedAgentRuntimeCatalogs } from '@main/lib/agent-runtime/extensions/service'
import { debugHarnessRuntime } from '@main/lib/agent-runtime/harness-debug-log'
import { agentHarnessModelCatalogsFromRuntimeCatalogs } from '@shared/agent-runtime/harness-model-catalog'

import { isFocusModeTabsOverlayEnabled } from './feature-gates'
import { getNativeSettingsPreferences } from './settings-preferences-store'
import { readRadiusDeclaredChatDefaults } from './radius-settings-toml'
import { getAppearanceSnapshot } from '@main/features/appearance/appearance-controller'

export function getSettingsPreferencesPayload(): Record<string, unknown> {
  const preferences = getNativeSettingsPreferences()
  const piRuntimeModelOverrides = getPiRuntimeModelOverrides()
  const preferencesWithRuntimeModels = {
    ...preferences,
    piRuntimeModelOverrides,
  }
  const agentHarnessRuntimeCatalogs = listRuntimeManagedAgentRuntimeCatalogs({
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
    appearanceSnapshot: getAppearanceSnapshot(),
    agentHarnessRuntimeCatalogs,
    agentHarnessModelCatalogs: agentHarnessModelCatalogsFromRuntimeCatalogs(agentHarnessRuntimeCatalogs),
    // Hand-declared new-chat identity from ~/.radius/settings.toml; validated
    // against the catalogs renderer-side by the runtime-selection resolver.
    radiusChatDefaults: readRadiusDeclaredChatDefaults(),
    // Resolved gate (env override + stored preference + build default) —
    // distinct from the raw `focusModeTabsOverlay` tri-state preference.
    focusModeTabsOverlayEnabled: isFocusModeTabsOverlayEnabled(preferences),
  }
}
