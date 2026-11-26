import { app, BrowserWindow, webContents } from 'electron'
import { unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setCloseDiagnosticSink } from '../../windows/close-diagnostic-events'
import { sampleQuitRenderers } from './quit-stack-sample'
import { createQuitLocalLog } from './quit-local-log'
import { QuitDiagnostics } from './quit-diagnostics'
import { consumeQuitDiagnostic } from './quit-diagnostic-checkpoint'
import { withSentryMain } from './sentry-runtime'

const localLog = createQuitLocalLog(() => join(app.getPath('userData'), 'diagnostics', 'quit.jsonl'))
const checkpointPath = () => join(app.getPath('userData'), 'quit-diagnostic.json')
export const quitDiagnostics = new QuitDiagnostics({
  emit: (event, attributes, level) => {
    localLog(event, attributes, level)
    withSentryMain(Sentry => Sentry.logger[level](event, attributes))
  },
  flush: timeoutMs => withSentryMain(Sentry => Sentry.flush(timeoutMs)),
  snapshot: () => {
    const windows = BrowserWindow.getAllWindows().filter(window => !window.isDestroyed())
    return { windowCount: windows.length, visibleWindowCount: windows.filter(window => window.isVisible()).length,
      webContentsCount: webContents.getAllWebContents().length }
  },
  stalled: (pending, context) => {
    const livePids = new Set(webContents.getAllWebContents().filter(contents => !contents.isDestroyed()).map(contents => contents.getOSProcessId()))
    sampleQuitRenderers(join(app.getPath('userData'), 'diagnostics'), pending.filter(row => livePids.has(Number(row.rendererPid))), context,
      (event, detail) => quitDiagnostics.record(event, detail))
  },
  checkpoint: attributes => {
    if (attributes) {
      // Only fixed phase/correlation metadata. Survives a blocked native quit or
      // force kill that cannot run a JS watchdog or send its last Sentry batch.
      writeFileSync(checkpointPath(), JSON.stringify({ quitRunId: attributes.quitRunId, quitAttempt: attributes.quitAttempt,
        quitPhase: attributes.quitPhase, createdAt: Date.now() }), { mode: 0o600 })
    } else {
      try { unlinkSync(checkpointPath()) } catch { /* No outstanding quit. */ }
    }
  },
})

setCloseDiagnosticSink((event, detail) => quitDiagnostics.closeEvent(event, detail))

export function reportInterruptedQuit(): void {
  try {
    const attributes = consumeQuitDiagnostic(checkpointPath())
    // "Interrupted" is evidence of an unfinished attempt, not a crash verdict:
    // the user may have force-quit while a legitimate confirmation was open.
    if (attributes) quitDiagnostics.record('interrupted', attributes, 'warn')
  } catch { /* Ordinary launch, or unavailable diagnostic storage. */ }
}
