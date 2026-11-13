import type { SentryMainSdk } from './sentry-runtime'

/** Client reports expose local filtering/overflow/rate limits, not server-side rejections. */
export function installIngestionHealth(Sentry: SentryMainSdk): void {
  Sentry.getClient()?.on('beforeEnvelope', envelope => {
    try {
      for (const [header, payload] of envelope[1]) {
        if (header.type !== 'client_report' || !payload || typeof payload !== 'object') continue
        const dropped = (payload as { discarded_events?: Array<{ reason: string; category: string; quantity: number }> }).discarded_events
        for (const item of dropped ?? []) {
          // Do not report discarded metric reports as more metrics: that would feed back.
          if (['metric', 'trace_metric', 'metric_bucket'].includes(item.category)) continue
          if (!Number.isFinite(item.quantity) || item.quantity <= 0) continue
          // Filter-policy counts are diagnostic; queue overflow and rate limits need attention.
          const actionable = !['event_processor', 'before_send', 'sample_rate'].includes(item.reason)
          Sentry.metrics.count('telemetry.client_discarded', item.quantity, { attributes: { reason: item.reason, category: item.category, actionable } })
        }
      }
    } catch { /* The transport must never depend on its own diagnostics. */ }
  })
}
