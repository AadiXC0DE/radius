import type { SentryTelemetryClient } from './sentry-telemetry-adapter-core'

export const CHROME_ACCESS_OUTCOMES = [
  'shown', 'requested', 'cancelled', 'invalid-folder', 'bookmark-failed',
  'unreadable', 'granted', 'skipped',
] as const
export type ChromeAccessOutcome = typeof CHROME_ACCESS_OUTCOMES[number]
export type BrowserImportFlowStage = 'discovery' | 'chrome-access' | 'wizard' | 'secret-access'
export type BrowserImportFlowOutcome = ChromeAccessOutcome
  | 'started' | 'completed' | 'failed' | 'spawn-failed' | 'worker-failed'
  | 'timed-out' | 'exited' | 'still-unreadable' | 'empty' | 'restored'
  | 'restore-unavailable' | 'retry' | 'partial' | 'unavailable'

export type BrowserImportFlowAttributes = {
  accessMode?: 'initial' | 'granted'
  presentationMode?: 'nux' | 'standalone'
  sourceBrowser?: 'chrome' | 'arc' | 'dia' | 'brave' | 'safari' | 'firefox'
  elapsedMs?: number
  exitCode?: number
  profileCount?: number
  warningCount?: number
  failedProfileCount?: number
  unavailableSourceCount?: number
  attempt?: number
  forcedAccess?: boolean
  accessRequired?: boolean
}

const FAILURE_OUTCOMES = new Set<BrowserImportFlowOutcome>([
  'failed', 'spawn-failed', 'worker-failed', 'timed-out', 'exited',
  'bookmark-failed', 'unreadable', 'still-unreadable', 'unavailable',
])

/** Explicit projection: never send native payloads, warning text, paths or errors. */
export function logBrowserImportFlowEvent(
  client: SentryTelemetryClient,
  stage: BrowserImportFlowStage,
  outcome: BrowserImportFlowOutcome,
  attributes: BrowserImportFlowAttributes = {},
): void {
  const data: Record<string, string | number | boolean> = { stage, outcome }
  if (attributes.accessMode === 'initial' || attributes.accessMode === 'granted') data.accessMode = attributes.accessMode
  if (attributes.presentationMode === 'nux' || attributes.presentationMode === 'standalone') data.presentationMode = attributes.presentationMode
  if (attributes.sourceBrowser && ['chrome', 'arc', 'dia', 'brave', 'safari', 'firefox'].includes(attributes.sourceBrowser)) data.sourceBrowser = attributes.sourceBrowser
  for (const key of ['elapsedMs', 'exitCode', 'profileCount', 'warningCount', 'failedProfileCount', 'unavailableSourceCount', 'attempt'] as const) {
    const value = attributes[key]
    if (typeof value === 'number' && Number.isFinite(value)) data[key] = Math.round(value)
  }
  for (const key of ['forcedAccess', 'accessRequired'] as const) {
    if (typeof attributes[key] === 'boolean') data[key] = attributes[key]
  }
  const event = `browser_import.flow.${stage}.${outcome}`
  const failed = FAILURE_OUTCOMES.has(outcome)
  const warning = outcome === 'partial' || (stage === 'chrome-access' && outcome === 'empty')
  const level = failed ? 'error' : warning ? 'warning' : 'info'
  if (failed) client.logger?.error?.(event, data)
  else if (warning) client.logger?.warn?.(event, data)
  else client.logger?.info?.(event, data)
  client.addBreadcrumb?.({ category: 'browser-import', message: event, level, data })
  // Expected permission requirements, picker cancellation and Skip are breadcrumbs,
  // not issues. Failed recovery and partial imports must remain queryable as issues.
  if (failed || warning) {
    client.captureMessage?.(event, {
      level,
      tags: { component: 'browser-import', event, stage, outcome },
      extra: data,
    })
  }
}
