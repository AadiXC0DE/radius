export const DEBUG_LOG_RECORD_CHANNEL = 'browser-shell:debug-log:record'

export type BrowserShellDebugLogPayload = {
  runId: string
  hypothesisId: string
  location: string
  message: string
  data: Record<string, unknown>
}
