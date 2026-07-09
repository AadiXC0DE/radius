import type { RuntimeManagedAgentExtension } from '@main/lib/agent-runtime/extensions/types.ts'
import type { AgentHarnessRuntimeProviderModelCatalog } from '@shared/agent-runtime/harness-model-catalog'

export interface HarnessModelCatalogRefreshIo {
  listExtensions(): RuntimeManagedAgentExtension[]
  hasCachedCatalog(provider: string): boolean
  cacheCatalog(catalog: AgentHarnessRuntimeProviderModelCatalog): void
  warn(message: string, error: unknown): void
}

/**
 * Fetch-on-connect policy for harness model catalogs. Harness settings
 * submit is the other write path (settings-router caches the catalog
 * returned from submit); this covers credentials that never pass through
 * submit — env-var keys and keys saved before catalog fetching existed.
 *
 * For every harness that exposes `models.fetch`, resolves as connected, and
 * has no cached catalog yet, fetch the live per-account catalog and cache
 * it. Failures are logged and retried on the next trigger (startup, an
 * agent-auth change, or a harness-registry change), so a transiently
 * offline start recovers without hammering the upstream API.
 */
export function createHarnessModelCatalogRefresher(
  io: HarnessModelCatalogRefreshIo,
): () => Promise<void> {
  const inFlightByProvider = new Map<string, Promise<void>>()

  return async function refreshMissingHarnessModelCatalogs(): Promise<void> {
    const refreshes: Promise<void>[] = []
    for (const extension of io.listExtensions()) {
      const fetchCatalog = extension.models?.fetch
      if (!fetchCatalog) continue
      if (io.hasCachedCatalog(extension.provider)) continue
      const statusController = extension.settings?.status ?? extension.auth?.status
      if (!statusController) continue

      const inFlight = inFlightByProvider.get(extension.provider)
      if (inFlight) {
        refreshes.push(inFlight)
        continue
      }

      const refresh = (async () => {
        const status = await statusController()
        if (!status.connected) return
        const catalog = await fetchCatalog()
        io.cacheCatalog(catalog)
      })()
        .catch((error) => {
          io.warn(
            `[browser-shell:harness-model-catalog] failed to refresh ${extension.provider} model catalog:`,
            error instanceof Error ? error.message : error,
          )
        })
        .finally(() => {
          if (inFlightByProvider.get(extension.provider) === refresh) {
            inFlightByProvider.delete(extension.provider)
          }
        })
      inFlightByProvider.set(extension.provider, refresh)
      refreshes.push(refresh)
    }
    await Promise.all(refreshes)
  }
}
