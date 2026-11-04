import type { WebContents, WebFrameMain } from 'electron'
import { clearImmediate, setImmediate } from 'node:timers'
import { setTimeout as delay } from 'node:timers/promises'
import type { RampartResult } from './model-service'

export type TextPaintBatch = {
  enabled: boolean
  documentId: string
  requests: { id: string; text: string }[]
}
type GateFrame = WebFrameMain & {
  textPaintGateVersion: number
  setTextPaintGateEnabled(enabled: boolean): Promise<boolean>
  nextTextPaintBatch(): Promise<TextPaintBatch>
  resolveTextPaintBatch(documentId: string, results: (RampartResult & { id: string; unavailable?: boolean })[]): Promise<boolean>
}
type GateContents = WebContents & { setTextPaintGateEnabled(enabled: boolean): Promise<void> }
type Model = { classify(texts: string[]): Promise<RampartResult[]>; stop(): void }
type Reader = { current: boolean; frame: GateFrame; processId: number; routingId: number }
type ReplySlice = { requests: TextPaintBatch['requests']; results: RampartResult[] | undefined; done: () => void }
type WorkItem = {
  session: Session
  reader: Reader
  batch: TextPaintBatch
  queuedAt: number
  offset: number
  acceptedAny: boolean
  deliveries: Promise<void>[]
  outbox: ReplySlice[]
  flush?: ReturnType<typeof setImmediate>
  done: () => void
}
type Session = {
  contents: GateContents
  readers: Map<WebFrameMain, Reader>
  metrics: NativeGateMetrics
  onCreated: (event: unknown, details: { frame: WebFrameMain | null }) => void
  onNavigated: (...args: unknown[]) => void
  onGone: () => void
  onDestroyed: () => void
}
export type NativeGateMetrics = {
  state: 'starting' | 'active' | 'unavailable'
  batches: number
  requests: number
  characters: number
  sensitiveSpans: number
  queueWaitMs: number
  inferenceMs: number
  roundTripMs: number
  staleBatches: number
  failures: number
  retries: number
}

/** Browser-only experimental consumer of the Electron text paint gate.
 * No DOM polling, text logs, disk cache, or page-provided approvals. The native
 * gate owns exact text/document identity and stays closed on any failure.
 * Native version 2 paints Invisible Ink and handles trusted hover in Blink.
 */
export class NativeTextPaintGateService {
  private sessions = new Map<number, Session>()
  private queue: WorkItem[] = []
  private pendingBatches = new Set<WorkItem>()
  private processing = false

  constructor(private model: Model) {}

  static supported(contents: WebContents): boolean {
    const native = contents as GateContents
    return (native.mainFrame as GateFrame).textPaintGateVersion >= 2 &&
      typeof native.setTextPaintGateEnabled === 'function' &&
      typeof (native.mainFrame as GateFrame).nextTextPaintBatch === 'function'
  }

  metrics(contents: WebContents): NativeGateMetrics | undefined {
    const metrics = this.sessions.get(contents.id)?.metrics
    return metrics && { ...metrics }
  }

  async enable(contents: WebContents): Promise<void> {
    if (this.sessions.has(contents.id)) return
    if (!NativeTextPaintGateService.supported(contents)) throw Error('This Electron build needs native text paint gate version 2. Rebuild the fork before enabling this preview.')
    const session: Session = {
      contents: contents as GateContents, readers: new Map(),
      metrics: { state: 'starting', batches: 0, requests: 0, characters: 0, sensitiveSpans: 0,
        queueWaitMs: 0, inferenceMs: 0, roundTripMs: 0, staleBatches: 0, failures: 0, retries: 0 },
      onCreated: (_event, { frame }) => { if (frame) this.attach(session, frame) },
      onNavigated: (...args) => {
        // Electron: event, url, statusCode, statusText, isMainFrame, processId, routingId.
        for (const frame of contents.mainFrame.framesInSubtree) {
          if (frame.processId === args[5] && frame.routingId === args[6]) this.attach(session, frame, true)
        }
      },
      onGone: () => { this.cancelReaders(session); session.metrics.state = 'unavailable' },
      onDestroyed: () => this.forget(session),
    }
    this.sessions.set(contents.id, session)
    contents.on('frame-created', session.onCreated)
    contents.on('did-frame-navigate', session.onNavigated)
    contents.on('render-process-gone', session.onGone)
    contents.once('destroyed', session.onDestroyed)
    try {
      // Browser preference is set before IPC, so future documents and OOPIFs
      // inherit withholding before their first paint. Existing frames ACK it.
      await session.contents.setTextPaintGateEnabled(true)
      if (!this.current(session)) return
      if (session.metrics.state === 'starting') session.metrics.state = 'active'
    } catch {
      // Do not turn the gate off after a partial/failed enable operation.
      session.metrics.state = 'unavailable'; session.metrics.failures++
      throw Error('The native text gate could not acknowledge every frame. Text remains withheld where enabled.')
    } finally {
      // A child renderer can disappear while the all-frame ACK is pending.
      // The browser reconciles its cover; surviving frames still need readers
      // to classify their text even when the initial ACK rejected.
      if (this.current(session)) {
        for (const frame of contents.mainFrame.framesInSubtree) this.attach(session, frame)
      }
    }
  }

  async disable(contents: WebContents): Promise<void> {
    const session = this.sessions.get(contents.id)
    if (!session) return
    this.forget(session)
    if (!contents.isDestroyed()) await session.contents.setTextPaintGateEnabled(false)
  }

  private current(session: Session, reader?: Reader): boolean {
    if (this.sessions.get(session.contents.id) !== session || session.contents.isDestroyed()) return false
    if (!reader) return true
    // Electron preserves a WebFrameMain wrapper across RenderFrameHost swaps.
    // Its old associated pipe can disconnect before did-frame-navigate arrives.
    // Match the renderer identity, not only the wrapper, before using a reply.
    return reader.current && session.readers.get(reader.frame) === reader &&
      !reader.frame.isDestroyed() && !reader.frame.detached &&
      reader.frame.processId === reader.processId && reader.frame.routingId === reader.routingId
  }

  private attach(session: Session, frame: WebFrameMain, replace = false): void {
    if (!this.current(session)) return
    const previous = session.readers.get(frame)
    if (previous && !replace) return
    if (previous) previous.current = false
    if (frame.isDestroyed() || frame.detached) return
    const reader: Reader = { frame: frame as GateFrame, current: true,
      processId: frame.processId, routingId: frame.routingId }
    session.readers.set(frame, reader)
    void this.read(session, reader)
  }

  private async read(session: Session, reader: Reader): Promise<void> {
    try {
      // Also covers frames created while enable's enumeration was in flight.
      // Initial/crashed RFHs can exist without a live renderer. The browser
      // preference already protects their next document; navigation reattaches.
      if (!await reader.frame.setTextPaintGateEnabled(true)) return
      while (this.current(session, reader)) {
        const batch = await reader.frame.nextTextPaintBatch()
        if (!this.current(session, reader) || !batch.enabled) break
        if (batch.requests.length === 0 || batch.requests.length > 24 ||
            batch.requests.some(request => typeof request.text !== 'string' || request.text.length > 4608) ||
            batch.requests.reduce((sum, request) => sum + request.text.length, 0) > 12000) throw Error('Invalid batch')
        // One outstanding batch per frame, and bounded cross-frame retention.
        // Queue saturation keeps the affected native glyphs withheld.
        if (this.pendingBatches.size >= 64) throw Error('Text gate capacity reached')
        await new Promise<void>(done => {
          const item: WorkItem = { session, reader, batch, queuedAt: performance.now(), offset: 0,
            acceptedAny: false, deliveries: [], outbox: [], done }
          this.pendingBatches.add(item)
          this.queue.push(item)
          void this.drain()
        })
      }
    } catch (error) {
      // Mojo can reject a read just before the sibling frame-deletion event
      // updates WebFrameMain. Yield once, then check the same reader again.
      // A still-current disconnected frame remains an error. This only defers
      // failure reporting; it never approves text or changes the native gate.
      if (this.current(session, reader) && error instanceof Error &&
          error.message === 'Text paint frame disconnected') await delay(0)
      if (this.current(session, reader)) {
        session.metrics.state = 'unavailable'; session.metrics.failures++
      }
    } finally {
      if (session.readers.get(reader.frame) === reader) session.readers.delete(reader.frame)
    }
  }

  private async drain(): Promise<void> {
    if (this.processing) return
    this.processing = true
    try {
      while (this.queue.length) {
        const item = this.queue.shift()
        if (!item) break
        const { session, reader, batch, queuedAt } = item
        let requeue = false
        try {
          if (!this.current(session, reader)) continue
          // One small slice per turn. A large frame cannot monopolize the
          // worker while newly visible frames wait behind its entire batch.
          const requests = batch.requests.slice(item.offset, item.offset + 4)
          const started = performance.now()
          session.metrics.queueWaitMs += started - queuedAt
          let results: RampartResult[] | undefined
          for (let attempt = 0; attempt < 2; attempt++) {
            try {
              results = await this.model.classify(requests.map(request => request.text))
              if (!Array.isArray(results) || results.length !== requests.length ||
                  results.some((result, index) => !Array.isArray(result?.spans) || result.spans.some(span =>
                    !Number.isInteger(span.start) || !Number.isInteger(span.end) || span.start < 0 ||
                    span.start >= span.end || span.end > requests[index].text.length))) throw Error('Invalid model verdict')
              break
            } catch {
              results = undefined
              if (!this.current(session, reader)) break
              if (!attempt) session.metrics.retries++
            }
          }
          session.metrics.inferenceMs += performance.now() - started
          if (!this.current(session, reader)) { session.metrics.staleBatches++; continue }
          // Do not idle the model behind each renderer acknowledgement. The
          // associated native pipe preserves delivery order and validates the
          // document/request IDs. At most one 24-request batch per frame is
          // outstanding; its reader resumes only after every reply settles.
          item.deliveries.push(this.queueReply(item, requests, results))
          item.offset += requests.length
          requeue = item.offset < batch.requests.length && this.current(session, reader)
        } catch {
          if (this.current(session, reader)) {
            session.metrics.state = 'unavailable'; session.metrics.failures++
          }
        } finally {
          if (requeue) this.queue.push(item)
          else void Promise.all(item.deliveries).then(() => this.complete(item))
        }
      }
    } finally { this.processing = false }
  }

  private queueReply(item: WorkItem, requests: TextPaintBatch['requests'], results: RampartResult[] | undefined): Promise<void> {
    return new Promise(done => {
      item.outbox.push({ requests, results, done })
      // Cached slices finish within this turn. Send their results together,
      // while a real asynchronous inference lets the earlier slice flush now.
      // This adds no timer delay and never combines different native batches.
      item.flush ??= setImmediate(() => {
        item.flush = undefined
        const slices = item.outbox.splice(0)
        void this.deliver(item, slices).then(() => { for (const slice of slices) slice.done() })
      })
    })
  }

  private async deliver(item: WorkItem, slices: ReplySlice[]): Promise<void> {
    const { session, reader, batch, queuedAt } = item
    try {
      if (!this.current(session, reader)) return
      const failed = slices.filter(slice => !slice.results).length
      if (failed) { session.metrics.state = 'unavailable'; session.metrics.failures += failed }
      const accepted = await reader.frame.resolveTextPaintBatch(batch.documentId,
        slices.flatMap(({ requests, results }) => results
          ? results.map((result, index) => ({ id: requests[index].id, spans: result.spans }))
          : requests.map(request => ({ id: request.id, spans: [], unavailable: true }))))
      if (!this.current(session, reader) || !accepted) { session.metrics.staleBatches++; return }
      for (const { requests, results } of slices) {
        if (!results) continue
        item.acceptedAny = true
        session.metrics.requests += requests.length
        session.metrics.characters += requests.reduce((sum, request) => sum + request.text.length, 0)
        session.metrics.sensitiveSpans += results.reduce((sum, result) => sum + result.spans.length, 0)
      }
      session.metrics.roundTripMs += performance.now() - queuedAt
    } catch {
      if (this.current(session, reader)) { session.metrics.state = 'unavailable'; session.metrics.failures++ }
    }
  }

  private complete(item: WorkItem): void {
    if (!this.pendingBatches.delete(item)) return
    if (item.flush) { clearImmediate(item.flush); item.flush = undefined }
    for (const slice of item.outbox.splice(0)) slice.done()
    if (item.acceptedAny) item.session.metrics.batches++
    item.done()
  }

  private cancelReaders(session: Session): void {
    for (const reader of session.readers.values()) reader.current = false
    session.readers.clear()
    this.queue = this.queue.filter(item => item.session !== session)
    for (const item of this.pendingBatches) if (item.session === session) this.complete(item)
  }

  private forget(session: Session): void {
    if (this.sessions.get(session.contents.id) !== session) return
    this.sessions.delete(session.contents.id)
    this.cancelReaders(session)
    session.contents.removeListener('frame-created', session.onCreated)
    session.contents.removeListener('did-frame-navigate', session.onNavigated)
    session.contents.removeListener('render-process-gone', session.onGone)
    session.contents.removeListener('destroyed', session.onDestroyed)
    if (!this.sessions.size) this.model.stop()
  }

  async stop(): Promise<void> {
    await Promise.all([...this.sessions.values()].map(session => this.disable(session.contents)))
  }
}
