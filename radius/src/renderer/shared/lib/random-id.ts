/**
 * Generate a short opaque identifier suitable for correlating in-flight
 * requests, drag preview sessions, attachment ids, etc.
 *
 * Prefers `crypto.randomUUID()` when available (all supported Electron
 * builds) and falls back to a timestamp + base36 random tail for the
 * rare environments where it isn't (e.g. some test harnesses). Pass an
 * optional `prefix` to scope the id to a feature so it's grep-friendly
 * in logs.
 */
export function randomId(prefix?: string): string {
  const body =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  return prefix ? `${prefix}:${body}` : body
}
