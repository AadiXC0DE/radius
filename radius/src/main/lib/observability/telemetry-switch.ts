/**
 * RADIUS_TELEMETRY_DISABLED=1 turns off everything that reports to our
 * production services: Sentry (main, which also carries renderer events),
 * product analytics, and Release Kit update checks (each check counts toward
 * installs and active users). CI sets it on every job so test launches never
 * inflate real users, installs, events or crashes.
 */
export const TELEMETRY_DISABLED_ENV = 'RADIUS_TELEMETRY_DISABLED'

export function telemetryDisabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[TELEMETRY_DISABLED_ENV] === '1'
}
