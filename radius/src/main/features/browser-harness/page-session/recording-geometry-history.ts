import type { AgentHarnessRecordingGeometry } from '@shared/browser-harness/agent-harness-contracts'

/** Ordered owner revisions, including the intervals while a mutation is in flight. */
export class RecordingGeometryHistory {
  private readonly entries: AgentHarnessRecordingGeometry[] = []
  private readonly listeners = new Set<() => void>()

  record(geometry: AgentHarnessRecordingGeometry): void {
    this.entries.push(structuredClone(geometry))
    // A bounded history also bounds each new subscriber's initial response.
    if (this.entries.length > 512) this.entries.shift()
    for (const listener of this.listeners) {
      try { listener() } catch { this.listeners.delete(listener) }
    }
  }

  snapshot(afterRevision = -1): AgentHarnessRecordingGeometry[] {
    return structuredClone(this.entries.filter(entry => entry.revision > afterRevision))
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
}

export function subscribeRecordingGeometryHistory(
  history: RecordingGeometryHistory,
  send: (value: unknown) => void,
  isClosed: () => boolean,
): () => void {
  let lastRevision = -1
  const publish = () => {
    if (isClosed()) { send({ closed: true }); return }
    const revisions = history.snapshot(lastRevision)
    const latest = revisions.at(-1)
    if (latest) lastRevision = latest.revision
    // A watermark lets the recorder wait for events racing frame delivery.
    send({ revisions, throughMs: Date.now() })
  }
  const unsubscribe = history.subscribe(publish)
  const heartbeat = setInterval(() => {
    try { publish() } catch { clearInterval(heartbeat); unsubscribe() }
  }, 100)
  try { publish() } catch (error) { clearInterval(heartbeat); unsubscribe(); throw error }
  return () => { clearInterval(heartbeat); unsubscribe() }
}
