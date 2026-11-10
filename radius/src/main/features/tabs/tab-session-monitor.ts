import { withSentryMain } from '@main/lib/observability/sentry-runtime'

const reported = new Set<string>()
/** One issue per failure class per process; never include paths, URLs, titles,
 * snapshots or native exception messages in persistence diagnostics. */
export function reportTabSessionFailure(operation: 'read' | 'write' | 'clear' | 'startup' | 'flush',
  reason: 'api-unavailable' | 'invalid-snapshot' | 'native-error' | 'round-trip-mismatch' | 'failed'): void {
  const key = `${operation}:${reason}`
  if (reported.has(key)) return
  withSentryMain(Sentry => {
    reported.add(key)
    Sentry.captureMessage('Browser tab session persistence failed', {
      level: 'error', fingerprint: ['tab-session-persistence', operation, reason],
      tags: { component: 'tab-session-persistence', operation, reason },
    })
  })
}
