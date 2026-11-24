/**
 * Turns off everything that reports to our production services: Sentry (main,
 * which also carries renderer events), product analytics, and Release Kit
 * update checks (each check counts toward installs and active users), so test
 * launches never inflate real users, installs, events or crashes.
 *
 * Off when RADIUS_TELEMETRY_DISABLED=1 (CI sets it on every job), and for any
 * launch that is a test: the test bridge (BSHELL_TEST_BRIDGE=1, set by every
 * end-to-end launcher) or a process started under Node's test runner
 * (NODE_TEST_CONTEXT). Test launchers often build the app's environment from
 * an allowlist, so the CI variable alone does not reach them.
 */
export const TELEMETRY_DISABLED_ENV = 'RADIUS_TELEMETRY_DISABLED'

export function telemetryDisabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[TELEMETRY_DISABLED_ENV] === '1'
    || env.BSHELL_TEST_BRIDGE === '1'
    || Boolean(env.NODE_TEST_CONTEXT)
}
