/** Shared observation channel; no Electron import and no authority over close votes. */
export type CloseDetail = Record<string, string | number | boolean>
let sink: ((event: string, detail: CloseDetail) => void) | undefined
export function setCloseDiagnosticSink(next: typeof sink): void { sink = next }
export function traceClose(event: string, detail: CloseDetail): void {
  try { sink?.(event, detail) } catch { /* Diagnostics cannot change close behavior. */ }
}
export async function traceCloseWait<T>(stage: string, windowId: number, work: () => Promise<T>): Promise<T> {
  const started = performance.now()
  traceClose('coordinator', { stage, windowId, pending: true })
  try {
    const result = await work()
    traceClose('coordinator', { stage, windowId, pending: false, accepted: result !== false,
      elapsedMs: Math.round(performance.now() - started) })
    return result
  } catch (error) {
    traceClose('coordinator', { stage, windowId, pending: false, reason: 'operation-rejected',
      elapsedMs: Math.round(performance.now() - started) })
    throw error
  }
}
