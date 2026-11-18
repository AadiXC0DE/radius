import { buildClaudeLoginFailureReport, type CliLoginFailureContext } from './cli-login-failure-data.ts'
import { withSentryMain } from './sentry-runtime'

export function reportClaudeLoginFailureToSentry(error: unknown, context: CliLoginFailureContext): void {
  const report = buildClaudeLoginFailureReport(error, context)
  if (!report) return
  try {
    withSentryMain((Sentry) => Sentry.captureMessage(report.message, report.options))
  } catch {
    // Reporting must not interfere with the existing login error dialog.
  }
}
