import type { BrowserShellChatEndPayload } from '@shared/chat/contracts'
import { buildHarnessFailureReport, type HarnessFailureContext } from './agent-harness-failure-data.ts'
import { withSentryMain } from './sentry-runtime'

export function reportHarnessFailureToSentry(payload: BrowserShellChatEndPayload, context: HarnessFailureContext): void {
  const report = buildHarnessFailureReport(payload, context)
  if (!report) return
  try {
    withSentryMain((Sentry) => Sentry.captureMessage(report.message, report.options))
  } catch {
    // Telemetry must not prevent the error from reaching chat or its journal.
  }
}
