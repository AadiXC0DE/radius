import * as Sentry from '@sentry/electron/renderer'
import { init as reactInit } from '@sentry/react'
import { getRadiusCoreSentryDiagnostics } from '@renderer/features/radius-core-surfaces/browser-shell-shim'
import { createChatDeliveryReporter, recordChatDeliveryDiagnostic, setChatDeliveryReporter } from '@shared/observability/chat-delivery-diagnostics'
import {
  sentryDiagnosticTraceSampleRate,
  trackSentryDiagnosticState,
  withSentryDiagnosticFilter,
} from '@shared/observability/sentry-diagnostics'

import {
  buildRadiusBrowserSentryRelease,
  buildRadiusBrowserSentryTags,
  getRadiusBrowserSentryEnvironment,
  readRadiusBrowserSentryDsn,
  shouldEnableRadiusBrowserSentry,
  RADIUS_BROWSER_SENTRY_IGNORE_ERRORS_RENDERER,
} from '@shared/observability/sentry-config'

type FrameworkInit = NonNullable<Parameters<typeof Sentry.init>[1]>

let initialized = false
let enabled = false
let diagnosticsEnabled = false

function fullDiagnostics(): boolean {
  return diagnosticsEnabled
}

export function initSentryRenderer(): void {
  if (initialized) return

  const metadata = {
    releaseLane: __RADIUS_BROWSER_RELEASE_LANE__,
    releaseChannel: __RADIUS_BROWSER_RELEASE_CHANNEL__,
    updateChecksEnabled: __RADIUS_BROWSER_UPDATE_CHECKS_ENABLED__,
  }
  const dsn = readRadiusBrowserSentryDsn(__RADIUS_BROWSER_SENTRY_DSN__, '')
  enabled = shouldEnableRadiusBrowserSentry({
    dsn,
    forceEnableInDev: __RADIUS_BROWSER_SENTRY_ENABLE_DEV__,
    isPackaged: !import.meta.env.DEV,
  })

  if (!enabled) {
    initialized = true
    return
  }

  try {
    Sentry.init(
      {
        dsn,
        environment: getRadiusBrowserSentryEnvironment(metadata, !import.meta.env.DEV),
        release: buildRadiusBrowserSentryRelease(__RADIUS_BROWSER_VERSION__),
        tracesSampler: ({ inheritOrSampleWith }) => sentryDiagnosticTraceSampleRate(
          fullDiagnostics(), 0.3, inheritOrSampleWith,
        ),
        enableLogs: true,
        sendDefaultPii: true,
        integrations: (integrations) => [
          ...integrations.map((integration) => withSentryDiagnosticFilter(integration, fullDiagnostics)),
          Sentry.browserTracingIntegration(),
        ],
        replaysSessionSampleRate: 0,
        replaysOnErrorSampleRate: 0,
        ignoreErrors: [...RADIUS_BROWSER_SENTRY_IGNORE_ERRORS_RENDERER],
        initialScope: {
          tags: buildRadiusBrowserSentryTags(metadata),
        },
        beforeSend(event) {
          const frames = event.exception?.values?.[0]?.stacktrace?.frames
          if (!fullDiagnostics() &&
            frames?.some(
              (frame) =>
                frame.filename?.includes('chrome-extension://') ||
                frame.filename?.includes('moz-extension://'),
            )
          ) {
            return null
          }
          return event
        },
      },
      reactInit as FrameworkInit,
    )
    // Electron's renderer SDK ignores initialScope; set this after init.
    Sentry.setTag('chatDeliveryRuntime', import.meta.env.DEV || __RADIUS_BROWSER_SENTRY_ENABLE_DEV__ ? 'development' : 'packaged')
    // Main owns the verified diagnostic state, including auth-read recovery.
    // Internal pages have a ContentView bridge before their browserShell shim.
    const diagnostics = window.browserShell?.sentryDiagnostics
      ?? (window.contentViewPage ? getRadiusCoreSentryDiagnostics() : undefined)
    if (diagnostics) {
      trackSentryDiagnosticState(diagnostics, (active) => {
        diagnosticsEnabled = active
        Sentry.setTag('fullDiagnostics', String(active))
      })
    }
    setChatDeliveryReporter(createChatDeliveryReporter(Sentry))
    recordChatDeliveryDiagnostic('diagnostics.ready')
    initialized = true
  } catch (error) {
    console.warn('[radius:sentry-runtime] Failed to initialize:', error)
    initialized = true
    enabled = false
  }
}

export function isSentryRendererEnabled(): boolean {
  return enabled
}

// Single gated entry point to the Sentry SDK from the renderer. All
// renderer-side adapters should call `withSentryRenderer` rather than
// reading the SDK directly, so the enabled-check is consolidated.
export function withSentryRenderer<T>(fn: (sentry: typeof Sentry) => T): T | undefined {
  if (!enabled) return undefined
  return fn(Sentry)
}

export type SentryRendererSdk = typeof Sentry
