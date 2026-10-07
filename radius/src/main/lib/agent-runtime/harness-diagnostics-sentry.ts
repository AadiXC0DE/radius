import { selectHarnessDiagnosticSummary } from './harness-diagnostic-summary.ts'
import type { HarnessDiagnostic } from './harness-diagnostics.ts'
import { redactHarnessLogText } from './harness-debug-log.ts'

/** Pure builder so the worker-to-Sentry boundary can be tested without Electron. */
export function buildHarnessDiagnosticBreadcrumb(diagnostic: HarnessDiagnostic, extensionId: string) {
  return {
    category: `agent-harness.${redactHarnessLogText(diagnostic.source).slice(0, 100)}`,
    level: diagnostic.level,
    message: `${redactHarnessLogText(diagnostic.category).slice(0, 100)}: ${redactHarnessLogText(diagnostic.message).slice(0, 300)}`,
    data: {
      extensionId,
      requestId: diagnostic.requestId,
      at: diagnostic.at,
      // Preserve the class even when Sentry removes the entire message.
      diagnosticCategory: redactHarnessLogText(diagnostic.category).slice(0, 100),
      messageLength: diagnostic.message.length,
      ...selectHarnessDiagnosticSummary(diagnostic.data),
    },
  }
}
