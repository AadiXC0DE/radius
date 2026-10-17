import type {
  BrowserImportSource,
  BrowserShellProfileImportStores,
} from '@shared/profiles/contracts'
import {
  buildBrowserImportTelemetryAttributes,
  logBrowserImportFailure,
  logBrowserImportStage,
  type BrowserImportTelemetryAttributes,
  type BrowserImportTelemetryStage,
} from '@shared/observability/browser-import-sentry-adapter-core'

import { withSentryMain } from './sentry-runtime'
import {
  logBrowserImportFlowEvent,
  type BrowserImportFlowStage,
  type BrowserImportFlowOutcome,
  type BrowserImportFlowAttributes,
} from '@shared/observability/browser-import-flow-telemetry'

export function captureBrowserImportFlowEvent(
  stage: BrowserImportFlowStage,
  outcome: BrowserImportFlowOutcome,
  attributes?: BrowserImportFlowAttributes,
  error?: unknown,
): void {
  // Observability must not interrupt consent, discovery, or worker cleanup.
  try {
    if (error !== null && (typeof error === 'object' || typeof error === 'function')) {
      if (reportedErrors.has(error)) return
      reportedErrors.add(error)
    }
    withSentryMain((sentry) => logBrowserImportFlowEvent(sentry, stage, outcome, attributes))
  } catch { /* Best-effort telemetry. */ }
}

const reportedErrors = new WeakSet<object>()

export function captureBrowserImportStage(
  sourceBrowser: BrowserImportSource,
  stage: BrowserImportTelemetryStage,
  stores: BrowserShellProfileImportStores,
  attributes?: BrowserImportTelemetryAttributes,
): void {
  withSentryMain((Sentry) => {
    logBrowserImportStage(
      Sentry,
      sourceBrowser,
      stage,
      buildBrowserImportTelemetryAttributes(sourceBrowser, stores, attributes),
    )
  })
}

export function captureBrowserImportFailure(
  sourceBrowser: BrowserImportSource,
  stage: BrowserImportTelemetryStage,
  stores: BrowserShellProfileImportStores,
  error: unknown,
  options: {
    attributes?: BrowserImportTelemetryAttributes
    sensitivePaths?: readonly string[]
  } = {},
): void {
  if (error !== null && (typeof error === 'object' || typeof error === 'function')) {
    if (reportedErrors.has(error)) return
    reportedErrors.add(error)
  }

  withSentryMain((Sentry) => {
    logBrowserImportFailure(
      Sentry,
      sourceBrowser,
      stage,
      error,
      buildBrowserImportTelemetryAttributes(sourceBrowser, stores, options.attributes),
      options.sensitivePaths,
    )
  })
}

export type { BrowserImportTelemetryStage }
