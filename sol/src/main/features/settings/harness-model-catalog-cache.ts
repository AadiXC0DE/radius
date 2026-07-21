import { BrowserWindow } from 'electron'

import type { AgentHarnessRuntimeProviderModelCatalog } from '@shared/agent-runtime/harness-model-catalog'
import { listRuntimeManagedAgentExtensions } from '@main/lib/agent-runtime/extensions/service.ts'

import { getNativeSettingsPreferences, updateNativeSettingsPreferences } from './settings-preferences-store'
import { getSettingsPreferencesPayload } from './settings-preferences-payload'
import { createHarnessModelCatalogRefresher } from './harness-model-catalog-refresh'

function broadcastSettingsPreferences(): void {
  const preferences = getSettingsPreferencesPayload()
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed()) continue
    window.webContents.send('settings-preferences-updated', preferences)
  }
}

export function cacheHarnessModelCatalog(
  catalog: AgentHarnessRuntimeProviderModelCatalog | undefined,
): void {
  if (!catalog) return
  updateNativeSettingsPreferences({
    agentHarnessModelCatalogs: {
      ...getNativeSettingsPreferences().agentHarnessModelCatalogs,
      [catalog.provider]: catalog,
    },
  })
  broadcastSettingsPreferences()
  // A settings submit that just fetched this catalog also fires an
  // agent-auth change; marking fresh keeps that trigger from refetching.
  harnessModelCatalogRefresher.markFresh(catalog.provider)
}

export function clearCachedHarnessModelCatalog(provider: string): void {
  const catalogs = { ...getNativeSettingsPreferences().agentHarnessModelCatalogs }
  delete catalogs[provider]
  updateNativeSettingsPreferences({ agentHarnessModelCatalogs: catalogs })
  broadcastSettingsPreferences()
}

const harnessModelCatalogRefresher = createHarnessModelCatalogRefresher({
  listExtensions: listRuntimeManagedAgentExtensions,
  cacheCatalog: cacheHarnessModelCatalog,
  warn: (message, error) => console.warn(message, error),
  now: Date.now,
})

export function scheduleHarnessModelCatalogRefresh(): void {
  void harnessModelCatalogRefresher.refresh().catch((error) => {
    console.warn('[browser-shell:harness-model-catalog] refresh failed:', error)
  })
}
