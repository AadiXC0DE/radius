import { withSentryMain } from '@main/lib/observability/sentry-runtime'
import { safeErrorAttributes } from '@inspector/observability'

const reported = new Set<string>()
const failedOperations = new Set<string>()
type Details = { error?: unknown; phase?: string; elapsedMs?: number; windowCount?: number; tabCount?: number; groupCount?: number }
/** One issue per failure class per process; never include paths, URLs, titles,
 * snapshots or native exception messages in persistence diagnostics. */
export function reportTabSessionFailure(operation: 'read' | 'write' | 'clear' | 'startup' | 'flush',
  reason: 'api-unavailable' | 'invalid-snapshot' | 'native-error' | 'round-trip-mismatch' | 'failed', details: Details = {}): void {
  const key = `${operation}:${reason}`
  failedOperations.add(operation)
  try { withSentryMain(Sentry => {
    Sentry.getActiveSpan()?.setStatus({ code: 2, message: 'internal_error' })
    const { error, ...counts } = details
    const extra = { ...counts, ...safeErrorAttributes(error) }
    Sentry.metrics.count('persistence.failure', 1, { attributes: { operation, reason } })
    Sentry.logger.error('persistence.failed', { operation, reason, ...extra })
    if (reported.has(key)) return
    reported.add(key)
    Sentry.captureMessage('Browser tab session persistence failed', {
      level: 'error', fingerprint: ['tab-session-persistence', operation, reason],
      tags: { component: 'tab-session-persistence', operation, reason, ownedOperation: 'true' }, extra,
    })
  }) } catch { /* Telemetry cannot change persistence outcomes. */ }
}

export function reportTabSessionSuccess(operation: string, elapsedMs: number): void {
  try { withSentryMain(Sentry => {
    Sentry.metrics.count('persistence.success', 1, { attributes: { operation } })
    Sentry.metrics.distribution('persistence.duration_ms', elapsedMs, { unit: 'millisecond', attributes: { operation } })
    if (failedOperations.delete(operation)) Sentry.logger.info('persistence.recovered', { operation, elapsedMs })
  }) } catch { /* Telemetry cannot change persistence outcomes. */ }
}
