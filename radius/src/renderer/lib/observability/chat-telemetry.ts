import type { ChatTelemetry } from '@inspector/contracts'
import {
  messageSentAnalyticsProvider,
  messageSentProductAnalyticsProperties,
} from '@renderer/features/chat/runtime/message-sent-product-analytics'
import { runtimeCatalogForProvider } from '@renderer/features/chat/runtime/browser-shell-runtime-provider-data'
import type { BrowserShellRuntimeProvider } from '@shared/chat/contracts'

import { withSentryRenderer } from './sentry-runtime'

type Attrs = Record<string, string | number | boolean | null | undefined>

// Helpers fold the enabled check, breadcrumb shape, and metric attribute
// coercion into one place so each ChatTelemetry callback below can stay a
// single expression.
const counter = (name: string, attributes?: Attrs): void => {
  withSentryRenderer((Sentry) => Sentry.metrics?.count(name, 1, { attributes }))
}

const distribution = (name: string, value: number, unit?: string): void => {
  withSentryRenderer((Sentry) => Sentry.metrics?.distribution(name, value, unit ? { unit } : undefined))
}

const info = (event: string, properties?: Record<string, unknown>): void => {
  withSentryRenderer((Sentry) => Sentry.logger?.info(event, properties))
}

const warn = (event: string, properties?: Record<string, unknown>): void => {
  withSentryRenderer((Sentry) => Sentry.logger?.warn(event, properties))
}

const breadcrumb = (
  category: string,
  message: string,
  data?: Record<string, unknown>,
  level: 'info' | 'warning' | 'error' = 'info',
): void => {
  withSentryRenderer((Sentry) => Sentry.addBreadcrumb({ category, data, level, message }))
}

const failureMessage = (
  message: string,
  payload: Record<string, unknown>,
  tags?: Record<string, string>,
): void => {
  withSentryRenderer((Sentry) =>
    Sentry.captureMessage(message, { extra: payload, level: 'error', tags }),
  )
}

const captureError = (
  error: unknown,
  extra?: Record<string, unknown>,
  tags?: Record<string, string>,
): void => {
  withSentryRenderer((Sentry) => Sentry.captureException(error, { extra, tags }))
}

export const browserShellChatTelemetry: ChatTelemetry = {
  onMessageSent(payload) {
    const provider = messageSentAnalyticsProvider(payload)
    const harnessId = provider
      ? runtimeCatalogForProvider(provider as BrowserShellRuntimeProvider)?.harnessId
      : undefined
    window.browserShell.productAnalytics?.capture(
      'radius_message_sent',
      messageSentProductAnalyticsProperties(payload, harnessId),
    )
    counter('chat.message_sent', {
      hasAttachments: payload.hasAttachments,
      hasMentions: payload.hasMentions,
      provider: payload.provider ?? 'unknown',
    })
  },
  onStreamingFailed(payload) {
    failureMessage('Radius Browser chat streaming failed', payload, {
      component: 'chat',
      errorType: payload.errorType,
    })
    counter('chat.streaming_failed', { errorType: payload.errorType })
  },
  onStreamingCancelled(payload) {
    info('chat.streaming_cancelled', payload)
  },
  onStreamingCompleted(payload) {
    counter('chat.streaming_completed')
    info('chat.streaming_completed', payload)
  },
  onAdapterDetected(payload) {
    breadcrumb('chat', 'adapter-detected', payload)
  },
  onToolCallStarted(payload) {
    breadcrumb('chat.tool', 'tool-call-started', payload)
  },
  onToolCallCompleted(payload) {
    counter('chat.tool_call_completed', { toolName: payload.toolName })
  },
  onTokenUsage(payload) {
    if (typeof payload.inputTokens === 'number') distribution('chat.tokens.input', payload.inputTokens)
    if (typeof payload.outputTokens === 'number') distribution('chat.tokens.output', payload.outputTokens)
    if (typeof payload.cachedTokens === 'number') distribution('chat.tokens.cached', payload.cachedTokens)
  },
  onCheckpointFailed(payload) {
    captureError(payload.error, { sessionId: payload.sessionId }, { component: 'checkpoint' })
  },
  onCheckpointStored(payload) {
    counter('checkpoint.ref_stored', { source: payload.source ?? 'primary' })
  },
  onCheckpointReturnedNull(payload) {
    warn('checkpoint.creation_returned_null', payload)
  },
  startRun(payload) {
    breadcrumb('chat.run', 'run-started', {
      model: payload.model,
      provider: payload.provider,
      sessionId: payload.sessionId,
      sessionKey: payload.sessionKey,
    })
  },
  endRun(payload) {
    counter('chat.run_completed', {
      model: payload.model ?? 'unknown',
      provider: payload.provider ?? 'unknown',
    })
    info('chat.run_completed', {
      responseLength: payload.response.length,
      sessionKey: payload.sessionKey,
    })
  },
  errorRun(payload) {
    failureMessage('Radius Browser chat run failed', payload, { component: 'chat.run' })
  },
  cancelRun(payload) {
    breadcrumb('chat.run', 'run-cancelled', payload)
  },
  onTtftUpdate(metrics) {
    if (typeof metrics?.ttftMs !== 'number') return
    distribution('chat.ttft_ms', metrics.ttftMs, 'millisecond')
  },
}
