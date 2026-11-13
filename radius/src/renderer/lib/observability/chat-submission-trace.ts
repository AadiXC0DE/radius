import type { TraceCarrier } from '@inspector/observability'
import { withSentryRenderer } from './sentry-runtime'

export function startChatSubmissionTrace(requestId: string): { trace: TraceCarrier; finish: (ok: boolean) => void } {
  try { return withSentryRenderer(Sentry => {
    const span = Sentry.startInactiveSpan({ name: 'chat.submit', op: 'ui.action', forceTransaction: true, attributes: { 'radius.request_id': requestId } })
    let finished = false
    return {
      trace: { sentryTrace: Sentry.spanToTraceHeader(span), baggage: Sentry.spanToBaggageHeader(span) },
      finish(ok: boolean) {
        if (finished) return
        finished = true
        try {
          span.setStatus({ code: ok ? 1 : 2, ...(ok ? {} : { message: 'internal_error' }) })
          Sentry.withActiveSpan(span, () => Sentry.logger.info('chat.submit.acknowledged', { requestId, ok }))
        } catch { /* Diagnostics never change a submitted chat request. */ }
        finally { try { span.end() } catch { /* SDK shutdown. */ } }
      },
    }
  }) ?? { trace: {}, finish() {} }
  } catch { return { trace: {}, finish() {} } }
}
