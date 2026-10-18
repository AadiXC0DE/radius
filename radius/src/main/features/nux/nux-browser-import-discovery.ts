import type { DiscoverBrowserImportsResult } from '@shared/profiles/contracts'

/** A single NUX run owns one speculative scan, consumed when import opens. */
export function createNuxBrowserImportDiscovery(
  discover: () => Promise<DiscoverBrowserImportsResult>,
) {
  let snapshot: DiscoverBrowserImportsResult | null = null
  let pending: Promise<DiscoverBrowserImportsResult> | null = null
  let generation = 0

  function start(): Promise<DiscoverBrowserImportsResult> {
    if (snapshot) return Promise.resolve(snapshot)
    if (pending) return pending

    const startedGeneration = generation
    const scan = discover()
      .catch((error: unknown): DiscoverBrowserImportsResult => {
        console.warn('[browser-shell:nux] browser import discovery unavailable:', error)
        return {
          profiles: [],
          warnings: ['Radius could not check for browser profiles. Choose Try Again to retry.'],
        }
      })
      .then((discovery) => {
        // Keep warnings (including access recovery) and empty results too. They
        // are ready to display, not a reason to repeat the scan at every step.
        if (generation === startedGeneration) snapshot = discovery
        return discovery
      })
      .finally(() => {
        if (pending === scan) pending = null
      })
    pending = scan
    return scan
  }

  return {
    prewarm(): void {
      void start()
    },
    hasSnapshot(): boolean {
      return snapshot !== null
    },
    async consume(): Promise<DiscoverBrowserImportsResult> {
      const startedGeneration = generation
      const discovery = await start()
      // The wizard owns this result now. Its permission recovery / Try Again
      // paths do fresh discovery; a later import cannot reuse a stale result.
      if (generation === startedGeneration) snapshot = null
      return discovery
    },
    reset(): void {
      generation += 1
      snapshot = null
      pending = null
    },
  }
}
