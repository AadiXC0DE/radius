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
): void {
  captureTelemetryError(
    client,
    'browser-import',
    eventName(sourceBrowser, stage, 'failed'),
    attributes,
    error,
  )
}
