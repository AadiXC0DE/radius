/**
 * A discovery scan may be limited to some sources. The list reaches the
 * discovery worker as one process argument, the same way for a utility
 * process and a worker thread.
 */
const SCOPE_ARG = '--browsers='

/** No list means every source, and no argument. */
export function discoveryScopeArgs(browsers?: readonly string[]): string[] {
  return browsers ? [SCOPE_ARG + [...new Set(browsers)].sort().join(',')] : []
}

export function discoveryScopeFromArgs(argv: readonly string[]): string[] | undefined {
  const arg = argv.find((value) => value.startsWith(SCOPE_ARG))
  return arg?.slice(SCOPE_ARG.length).split(',').filter(Boolean)
}
