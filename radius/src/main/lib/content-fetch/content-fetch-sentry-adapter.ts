// Sentry adapter for the content-fetch telemetry sink.
//
// Lives next to the telemetry contract (`telemetry.ts`) so the binding stays
// co-located with the interface. The adapter is wired into `setTelemetrySink`
// from `main/index.ts` at `whenReady`; content-fetch code never imports
// Sentry directly.

import { withSentryMain } from '@main/lib/observability/sentry-runtime'
import { toSentryMetricAttributes } from '@shared/observability/sentry-telemetry-adapter-core'
import type { TelemetrySink } from './telemetry'

export function createSentryContentFetchTelemetrySink(): TelemetrySink {
  return (event) => {
    withSentryMain((Sentry) => {
      const attributes = toSentryMetricAttributes(event.attributes)
      Sentry.metrics?.count(event.name, 1, { attributes })

      const isError = event.name.includes('.error.')
      if (isError) {
        Sentry.logger?.warn(event.name, event.attributes)
        Sentry.addBreadcrumb({
          category: 'content-fetch',
          data: event.attributes,
          level: 'warning',
          message: event.name,
        })
        return
      }

      Sentry.logger?.info(event.name, event.attributes)
    })
  }
}
