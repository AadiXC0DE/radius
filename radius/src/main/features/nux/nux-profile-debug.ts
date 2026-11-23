/** Opt-in local diagnostics. Callers supply only IDs, counts and decision flags. */
let sequence = 0
export function nuxProfileDebug(event: string, details: () => Record<string, unknown>): void {
  if (process.env.RADIUS_DEBUG_NUX_PROFILES !== '1') return
  try {
    console.info('[radius:nux-profile-debug]', JSON.stringify({
      event, sequence: ++sequence, at: new Date().toISOString(),
      uptimeMs: Math.round(process.uptime() * 1000), pid: process.pid, ...details(),
    }))
  } catch {
    // Diagnostics must never interrupt import or authorize cleanup.
    console.warn('[radius:nux-profile-debug] snapshot unavailable', event)
  }
}
