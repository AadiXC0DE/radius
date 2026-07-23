import * as Sentry from '@sentry/electron/renderer'
import { init as reactInit } from '@sentry/react'

import {
  buildSolBrowserSentryRelease,
  buildSolBrowserSentryTags,
  getSolBrowserSentryEnvironment,
  readSolBrowserSentryDsn,
  shouldEnableSolBrowserSentry,
  SOL_BROWSER_SENTRY_IGNORE_ERRORS_RENDERER,
} from '@shared/observability/sentry-config'

type FrameworkInit = NonNullable<Parameters<typeof Sentry.init>[1]>

let initialized = false
let enabled = false

export function initSentryRenderer(): void {
  if (initialized) return

  const metadata = {
    releaseLane: __SOL_BROWSER_RELEASE_LANE__,
    releaseChannel: __SOL_BROWSER_RELEASE_CHANNEL__,
    updateChecksEnabled: __SOL_BROWSER_UPDATE_CHECKS_ENABLED__,
  }
  const dsn = readSolBrowserSentryDsn(__SOL_BROWSER_SENTRY_DSN__, '')
  enabled = shouldEnableSolBrowserSentry({
    dsn,
    forceEnableInDev: __SOL_BROWSER_SENTRY_ENABLE_DEV__,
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
        environment: getSolBrowserSentryEnvironment(metadata, !import.meta.env.DEV),
        release: buildSolBrowserSentryRelease(__SOL_BROWSER_VERSION__),
        tracesSampleRate: 0.3,
        enableLogs: true,
        sendDefaultPii: false,
        integrations: [Sentry.browserTracingIntegration()],
        replaysSessionSampleRate: 0,
        replaysOnErrorSampleRate: 0,
        ignoreErrors: [...SOL_BROWSER_SENTRY_IGNORE_ERRORS_RENDERER],
        initialScope: {
          tags: buildSolBrowserSentryTags(metadata),
        },
        beforeSend(event) {
          const frames = event.exception?.values?.[0]?.stacktrace?.frames
          if (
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
    initialized = true
  } catch (error) {
    console.warn('[sol:sentry-runtime] Failed to initialize:', error)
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
