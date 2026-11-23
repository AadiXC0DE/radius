/**
 * A discovery scan can be narrowed when the caller already knows what it is
 * after. The narrowing reaches the discovery worker as process arguments, the
 * same way for a utility process and a worker thread.
 */
export type DiscoveryScope = {
  /** Sources to scan. Omitted, every supported source is scanned. */
  browsers?: readonly string[]
  /**
   * Skip opening each Chromium profile's databases to see which kinds of data
   * it holds. Those profiles then report no availability at all, so pass this
   * only when the caller has already chosen what to import.
   */
  skipSurfaceProbes?: boolean
}

const BROWSERS_ARG = '--browsers='
const SKIP_SURFACE_PROBES_ARG = '--skip-surface-probes'

/** An empty scope means a full scan, and no arguments. */
export function discoveryScopeArgs(scope: DiscoveryScope = {}): string[] {
  return [
    ...(scope.browsers ? [BROWSERS_ARG + [...new Set(scope.browsers)].sort().join(',')] : []),
    ...(scope.skipSurfaceProbes ? [SKIP_SURFACE_PROBES_ARG] : []),
  ]
}

export function discoveryScopeFromArgs(argv: readonly string[]): DiscoveryScope {
  const browsers = argv.find((value) => value.startsWith(BROWSERS_ARG))
  return {
    ...(browsers !== undefined ? { browsers: browsers.slice(BROWSERS_ARG.length).split(',').filter(Boolean) } : {}),
    ...(argv.includes(SKIP_SURFACE_PROBES_ARG) ? { skipSurfaceProbes: true } : {}),
  }
}
