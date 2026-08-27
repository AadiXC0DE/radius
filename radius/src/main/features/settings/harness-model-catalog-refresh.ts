import type { RuntimeManagedAgentExtension } from '@main/lib/agent-runtime/extensions/types.ts'
import {
  agentHarnessModelCatalogCacheScope,
  type AgentHarnessModelCatalogListInput,
  type AgentHarnessRuntimeProviderModelCatalog,
} from '@shared/agent-runtime/harness-model-catalog'

export interface HarnessModelCatalogRefreshIo {
  listExtensions(): RuntimeManagedAgentExtension[]
  cacheCatalog(catalog: AgentHarnessRuntimeProviderModelCatalog): void
  warn(message: string, error: unknown): void
  now(): number
  resolveInput?(extension: RuntimeManagedAgentExtension): Promise<AgentHarnessModelCatalogListInput & { credentialSource?: string }>
}

export interface HarnessModelCatalogRefresher {
  /** Refresh catalogs for connected harnesses whose cache isn't fresh. */
  refresh(): Promise<void>
  /**
   * Record that `provider`'s catalog was just fetched through another path
   * (e.g. settings submit), so the next trigger doesn't refetch immediately.
   */
  markFresh(provider: string, credentialSource?: string): void
}

/**
 * How long a fetched catalog is considered fresh. Within this window the
 * refresher skips refetching — long enough to absorb the auth-changed
 * trigger that fires right after a settings submit already cached the
 * catalog, short enough that credential changes outside the submit path
 * (env-var key rotation, dashboard model toggles) converge on the next
 * trigger instead of persisting a stale account's entitlements.
 */
export const HARNESS_MODEL_CATALOG_FRESH_MS = 5 * 60_000

/**
 * Refresh-on-connect policy for harness model catalogs. Harness settings
 * submit is the other write path (settings-router caches the catalog
 * returned from submit); this covers credentials that never pass through
 * submit — env-var keys and keys saved before catalog fetching existed —
 * and re-syncs already-cached catalogs so upstream changes (a different
 * account's key, models toggled in the provider dashboard) don't stick
 * around stale. For every harness that exposes `models.fetch` and resolves
 * as connected, fetch the live per-account catalog and cache it, unless a
 * fetch within the freshness window already did. Failures are logged, keep
 * the cached copy, and retry on the next trigger (startup, an agent-auth
 * change, or a harness-registry change).
 */
export function createHarnessModelCatalogRefresher(
  io: HarnessModelCatalogRefreshIo,
): HarnessModelCatalogRefresher {
  const inFlightByProvider = new Map<string, Promise<void>>()
  const freshUntilByProvider = new Map<string, number>()

  return {
    markFresh(provider: string, credentialSource?: string): void {
      freshUntilByProvider.set(
        agentHarnessModelCatalogCacheScope(provider, credentialSource),
        io.now() + HARNESS_MODEL_CATALOG_FRESH_MS,
      )
    },
    async refresh(): Promise<void> {
      const refreshes: Promise<void>[] = []
      for (const extension of io.listExtensions()) {
        const fetchCatalog = extension.models?.fetch
        if (!fetchCatalog) continue
        const statusController = extension.settings?.status ?? extension.auth?.status
        if (!statusController) continue
        const input = await io.resolveInput?.(extension) ?? {}
        const refreshKey = agentHarnessModelCatalogCacheScope(extension.provider, input.credentialSource)
        if ((freshUntilByProvider.get(refreshKey) ?? 0) > io.now()) continue

        const inFlight = inFlightByProvider.get(refreshKey)
        if (inFlight) {
          refreshes.push(inFlight)
          continue
        }

        const refresh = (async () => {
          const status = await statusController({
            setupLaneId: input.setupLaneId,
            secretValues: input.secretValues,
          })
          if (!status.connected) return
          const catalog = await fetchCatalog(input)
          freshUntilByProvider.set(refreshKey, io.now() + HARNESS_MODEL_CATALOG_FRESH_MS)
          io.cacheCatalog(catalog)
        })()
          .catch((error) => {
            io.warn(
              `[browser-shell:harness-model-catalog] failed to refresh ${extension.provider} model catalog:`,
              error instanceof Error ? error.message : error,
            )
          })
          .finally(() => {
            if (inFlightByProvider.get(refreshKey) === refresh) {
              inFlightByProvider.delete(refreshKey)
            }
          })
        inFlightByProvider.set(refreshKey, refresh)
        refreshes.push(refresh)
      }
      await Promise.all(refreshes)
    },
  }
}
