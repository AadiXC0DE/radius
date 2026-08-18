/**
 * Ensures the value the browser_run cell returns is JSON-serialisable for
 * transport back through the pi RPC layer. Non-serialisable values (e.g.
 * functions, circular structures) become string representations.
 */
export function serializeBrowserRunResult(value: unknown): unknown {
  if (value === undefined) return null
  try {
    JSON.stringify(value)
    return value
  } catch {
    return String(value)
  }
}
