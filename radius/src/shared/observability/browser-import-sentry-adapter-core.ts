import type {
  BrowserImportSource,
  BrowserShellProfileImportStores,
} from '../profiles/types'
import {
  captureTelemetryError,
  type SentryTelemetryClient,
} from './sentry-telemetry-adapter-core'

export type BrowserImportTelemetryStage =
  | 'profile-create'
  | 'startup-tabs'
  | 'profile-built-ins'
  | 'secrets-import'
  | 'extensions-import'
  | 'archive-import'
  | 'archive-read'
  | 'bookmarks-import'
  | 'history-import'
  | 'profile-stores-flush'
  | 'passwords-import'
  | 'cookies-import'
  | 'profile-persist'
  | 'complete'

export type BrowserImportTelemetryAttributes = Record<
  string,
  string | number | boolean | null | undefined
>

const REDACTED_IMPORT_PATH = '[redacted browser import path]'

function redactSensitiveValues(value: string, sensitivePaths: readonly string[]): string {
  return [...new Set(sensitivePaths.filter((path) => path.length > 0))]
    .sort((left, right) => right.length - left.length)
    .reduce((redacted, path) => redacted.replaceAll(path, REDACTED_IMPORT_PATH), value)
}

export function redactBrowserImportError(
  error: unknown,
  sensitivePaths: readonly string[],
): unknown {
  if (sensitivePaths.length === 0) return error
  if (!(error instanceof Error)) {
    return redactSensitiveValues(String(error), sensitivePaths)
  }

  const redacted = new Error(redactSensitiveValues(error.message, sensitivePaths))
  redacted.name = error.name
  if (error.stack) {
    redacted.stack = redactSensitiveValues(error.stack, sensitivePaths)
  }
  return redacted
}

export function buildBrowserImportTelemetryAttributes(
  sourceBrowser: BrowserImportSource,
  stores: BrowserShellProfileImportStores,
  attributes: BrowserImportTelemetryAttributes = {},
): BrowserImportTelemetryAttributes {
  const requestedSurfaces = Object.entries(stores)
    .filter(([, enabled]) => enabled === true)
    .map(([surface]) => surface)
    .sort()
    .join(',') || 'none'

  return {
    sourceBrowser,
    requestedSurfaces,
    ...attributes,
  }
}

function eventName(
  sourceBrowser: BrowserImportSource,
  stage: BrowserImportTelemetryStage,
  suffix?: 'failed',
): string {
  return `browser_import.${sourceBrowser}.${stage}${suffix ? `.${suffix}` : ''}`
}

export function logBrowserImportStage(
  client: SentryTelemetryClient,
  sourceBrowser: BrowserImportSource,
  stage: BrowserImportTelemetryStage,
  attributes: BrowserImportTelemetryAttributes,
): void {
  const event = eventName(sourceBrowser, stage)
  client.logger?.info?.(event, attributes)
  client.addBreadcrumb?.({
    category: 'browser-import',
    data: attributes,
    level: 'info',
    message: event,
  })
}

export function logBrowserImportFailure(
  client: SentryTelemetryClient,
  sourceBrowser: BrowserImportSource,
  stage: BrowserImportTelemetryStage,
  error: unknown,
  attributes: BrowserImportTelemetryAttributes,
  sensitivePaths: readonly string[] = [],
): void {
  captureTelemetryError(
    client,
    'browser-import',
    eventName(sourceBrowser, stage, 'failed'),
    attributes,
    redactBrowserImportError(error, sensitivePaths),
  )
}
