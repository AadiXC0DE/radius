import { randomUUID } from 'node:crypto'
import { safeErrorAttributes } from '@inspector/observability'
import { withSentryMain, type SentryMainSdk } from './sentry-runtime'

type Attributes = Record<string, string | number | boolean>
function report(callback: () => void): void {
  try { callback() } catch { /* Telemetry must never alter application outcomes. */ }
}
function successful(value: unknown): boolean {
  return value !== false && !(value && typeof value === 'object' && 'ok' in value && value.ok === false)
}

export function ownedServiceTraceHeaders(url: string): Record<string, string> {
  try {
    if (!/^https:\/\/(?:[a-z0-9-]+\.)*(?:radiusbrowser\.com|tryinspector\.com|release-kit\.dev)(?:\/|$)/i.test(url)) return {}
    return Object.fromEntries(Object.entries(withSentryMain(Sentry => Sentry.getTraceData()) ?? {}).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
  } catch { return {} }
}

/** Executes application work exactly once, even when SDK setup/reporting throws. */
export function observeOperation<T>(
  name: string,
  operation: () => Promise<T>,
  attributes: Attributes = {},
  options: { isSuccess?: (result: T) => boolean; isExpectedError?: (error: unknown) => boolean } = {},
): Promise<T> {
  let pending: Promise<T> | undefined
  const run = (Sentry?: SentryMainSdk, span?: ReturnType<SentryMainSdk['startInactiveSpan']>) => {
    if (pending) return pending
    const startedAt = performance.now()
    pending = Promise.resolve().then(operation).then(result => {
      report(() => {
        const ok = (options.isSuccess ?? successful)(result)
        span?.setStatus({ code: ok ? 1 : 2, ...(ok ? {} : { message: 'internal_error' }) })
        Sentry?.logger[ok ? 'info' : 'warn'](`${name}.finished`, { ...attributes, ok, elapsedMs: performance.now() - startedAt })
        Sentry?.metrics.count('operation.completed', 1, { attributes: { operation: name, outcome: ok ? 'success' : 'failure' } })
      })
      return result
    }, error => {
      report(() => {
        if (options.isExpectedError?.(error)) {
          span?.setStatus({ code: 1 })
          Sentry?.logger.info(`${name}.expected`, { ...attributes, elapsedMs: performance.now() - startedAt, ...safeErrorAttributes(error) })
          Sentry?.metrics.count('operation.completed', 1, { attributes: { operation: name, outcome: 'expected' } })
          return
        }
        span?.setStatus({ code: 2, message: 'internal_error' })
        Sentry?.logger.error(`${name}.failed`, { ...attributes, elapsedMs: performance.now() - startedAt, ...safeErrorAttributes(error) })
        Sentry?.metrics.count('operation.completed', 1, { attributes: { operation: name, outcome: 'failure' } })
        Sentry?.captureException(error, { tags: { component: name, ownedOperation: 'true' } })
      })
      throw error
    })
    return pending
  }
  try {
    const observed = withSentryMain(Sentry => Sentry.startSpan({ name, op: name, attributes: { ...attributes, 'radius.operation_id': randomUUID() } }, span => {
      report(() => Sentry.logger.info(`${name}.started`, attributes))
      return run(Sentry, span)
    }))
    // Sentry may return a separate chain that closes the span and forwards the
    // rejection. Consume that chain even when the application promise wins.
    if (observed) void Promise.resolve(observed).catch(() => {})
    // The application promise is authoritative if an SDK callback throws after invoking it.
    return pending ?? observed ?? run()
  } catch { return pending ?? run() }
}

/** Synchronous native persistence work needs a real active span, without changing its API. */
export function observeSyncOperation<T>(name: string, operation: () => T): T {
  let invoked = false
  let result: T | undefined
  let thrown: unknown
  let failed = false
  const run = (span?: ReturnType<SentryMainSdk['startInactiveSpan']>) => {
    if (!invoked) {
      invoked = true
      try { result = operation() } catch (error) { failed = true; thrown = error }
      // Preserve a more specific failure recorded inside a non-throwing operation.
      if (failed || !successful(result)) report(() => span?.setStatus({ code: 2 }))
    }
    return result
  }
  try { withSentryMain(Sentry => Sentry.startSpan({ name, op: name }, span => run(span))) } catch { /* SDK failure only. */ }
  if (!invoked) run()
  if (failed) throw thrown
  return result as T
}
