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
  attributes?: BrowserImportTelemetryAttributes,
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
      buildBrowserImportTelemetryAttributes(sourceBrowser, stores, attributes),
    )
  })
}

export type { BrowserImportTelemetryStage }
