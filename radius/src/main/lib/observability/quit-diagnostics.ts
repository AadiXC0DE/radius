import { randomUUID } from 'node:crypto'

type Attributes = Record<string, string | number | boolean>
type Level = 'info' | 'warn' | 'error'
export type QuitDiagnosticPhase = 'idle' | 'confirmation' | 'saving' | 'hiding-windows' | 'voting' | 'cleaning' | 'ready'

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return value !== null && (typeof value === 'object' || typeof value === 'function')
    && 'then' in value && typeof value.then === 'function'
}

const numericFields = new Set(['windowId', 'webContentsId', 'rendererPid', 'mainPid', 'presentationHostId',
  'tabId', 'transactionId', 'windowGeneration', 'sequence', 'nativeTimestampMs', 'frameRoutingId', 'frameProcessId', 'promptCount', 'guestGeneration', 'generation', 'replyGeneration', 'elapsedMs', 'exitCode', 'windowCount', 'visibleWindowCount', 'webContentsCount'])
const booleanFields = new Set(['pending', 'defaultPrevented', 'deferred', 'accepted', 'proceed',
  'shellPending', 'guestPending', 'shellCancelled', 'frozen', 'cancelled', 'visible', 'hostVisible', 'keyboardActive', 'appQuitRequested', 'updateRestartWindowCloseGuarded', 'skipped', 'flushed'])

/** Window observations must never forward a URL, title, profile, path or raw error. */
export function quitDiagnosticAttributes(detail: Record<string, unknown>): Attributes {
  const attributes: Attributes = {}
  for (const [key, value] of Object.entries(detail)) {
    if (numericFields.has(key) && typeof value === 'number' && Number.isFinite(value)) attributes[key] = value
    if (booleanFields.has(key) && typeof value === 'boolean') attributes[key] = value
  }
  return attributes
}

/** Observation only. Deadlines report outstanding work; they never settle an unload vote. */
export class QuitDiagnostics {
  private readonly runId = randomUUID()
  private attempt = 0
  private active = false
  private startedAt = 0
  private phaseStartedAt = 0
  private phase: QuitDiagnosticPhase = 'idle'
  private source = 'electron'
  private timers: ReturnType<typeof setTimeout>[] = []
  private sampleTimer: ReturnType<typeof setTimeout> | undefined
  private sampled = false
  private readonly pending = new Set<string>()
  private readonly closeWaits = new Map<string, Attributes>()
  private readonly transactionContexts = new Map<number, Attributes>()

  constructor(private readonly ports: {
    emit(event: string, attributes: Attributes, level: Level): void
    flush(timeoutMs: number): Promise<unknown> | undefined
    snapshot(): Attributes
    checkpoint?(attributes: Attributes | null): void
    stalled?(pending: Attributes[], context: Attributes): void
  }) {}

  begin(source = 'electron'): void {
    if (this.active) return
    this.active = true
    this.attempt++
    this.source = source
    this.startedAt = performance.now()
    this.pending.clear()
    this.closeWaits.clear()
    this.sampled = false
    this.setPhase('confirmation')
    for (const waitMs of [5_000, 15_000, 30_000]) {
      const timer = setTimeout(() => {
        this.record('watchdog', { waitMs, pendingCloseCount: this.closeWaits.size }, 'warn')
        for (const detail of this.closeWaits.values()) this.record('pending-close', { ...detail, waitMs }, 'warn')
        void this.flush()
      }, waitMs)
      timer.unref()
      this.timers.push(timer)
    }
  }

  setPhase(phase: QuitDiagnosticPhase): void {
    if (phase !== 'voting') {
      clearTimeout(this.sampleTimer)
      this.sampleTimer = undefined
    } else if (this.active && !this.sampled && !this.sampleTimer) {
      this.sampleTimer = setTimeout(() => {
        this.sampleTimer = undefined
        this.sampled = true
        try { this.ports.stalled?.([...this.closeWaits.values()], this.attributes()) } catch { /* Best effort. */ }
      }, 15_000)
      this.sampleTimer.unref()
    }
    this.phase = phase
    this.phaseStartedAt = performance.now()
    this.record('phase')
    this.checkpoint()
  }

  record(event: string, attributes: Attributes = {}, level: Level = 'info'): void {
    try { this.ports.emit(`radius.quit.${event}`, { ...this.attributes(), ...this.ports.snapshot(), ...attributes }, level) }
    catch { /* Diagnostics must not change shutdown. */ }
  }

  windowEvent(event: string, detail: Record<string, unknown>): void {
    if (event === 'window-close:observing') return
    const key = `window:${detail.windowId}`
    if (event === 'window-close:closed') {
      for (const [waitKey, wait] of this.closeWaits) {
        if (wait.windowId === detail.windowId && (waitKey.startsWith('transaction:') || waitKey.startsWith('native:'))) {
          this.closeWaits.delete(waitKey)
        }
      }
    }
    if (detail.pending === true) this.closeWaits.set(key, { ...quitDiagnosticAttributes(detail), stage: event })
    if (['window-close:native-cancelled', 'window-close:closed', 'window-close:prevented',
      'window-close:coordinator-rejected'].includes(event)
      || (event === 'window-close:coordinator-reply' && detail.accepted === false)
      || (event === 'window-close:shell-beforeunload-decision' && detail.accepted === false)) this.closeWaits.delete(key)
    this.record('window', { ...quitDiagnosticAttributes(detail), windowEvent: event },
      /unresponsive|renderer-gone|rejected/.test(event) ? 'warn' : 'info')
  }

  /** Callers supply only fixed stage/reason enums plus sanitized numeric metadata. */
  closeEvent(event: string, detail: Attributes): void {
    if (event === 'transaction' && detail.reason === 'started' && typeof detail.transactionId === 'number') {
      if (this.transactionContexts.size >= 128) {
        const oldest = this.transactionContexts.keys().next().value
        if (oldest !== undefined) this.transactionContexts.delete(oldest)
      }
      this.transactionContexts.set(detail.transactionId, this.attributes())
    }
    const original = typeof detail.transactionId === 'number' ? this.transactionContexts.get(detail.transactionId) : undefined
    if (original && original.quitAttempt !== this.attempt) {
      this.record(event, { ...detail, ...original, quitActive: false, lateReply: true })
      return
    }
    const key = `${event}:${detail.windowId ?? 0}:${detail.tabId ?? 0}:${event === 'coordinator' ? detail.stage : detail.scope ?? ''}`
    const stage = String(detail.nativeStage ?? '')
    if (event === 'native' && stage === 'transaction-commit') {
      const transactionKey = `transaction:${detail.windowId ?? 0}:0:`
      if (this.closeWaits.get(transactionKey)?.transactionId === detail.transactionId) this.closeWaits.delete(transactionKey)
    }
    const pending = event === 'native'
      ? (detail.scope === 'guest' ? stage === 'dispatch-beforeunload'
        : ['shell-dispatch-beforeunload', 'guest-dispatch', 'transaction-vote-accepted'].includes(stage))
      : detail.pending === true
    const terminal = event !== 'native' ? detail.pending === false
      : stage !== 'foreign-beforeunload-reply'
        && /reply|shell-accepted|accepted-no-handler|rejected|cancel|commit|veto|renderer-gone|document-changed|unregister/.test(stage)
    const previous = this.closeWaits.get(key)
    if (event === 'native' && previous && typeof detail.generation === 'number'
      && typeof previous.generation === 'number' && detail.generation < previous.generation) {
      this.record(event, { ...detail, lateReply: true }); return
    }
    if (event === 'native' && detail.scope === 'window' && stage.startsWith('guest-reply-')
      && typeof detail.replyGeneration === 'number' && typeof detail.guestGeneration === 'number'
      && detail.replyGeneration !== detail.guestGeneration) {
      this.record(event, { ...detail, lateReply: true }); return
    }
    if (pending && this.closeWaits.size < 512) this.closeWaits.set(key, detail)
    else if (terminal) this.closeWaits.delete(key)
    else if (previous) this.closeWaits.set(key, { ...previous, ...detail })
    this.record(event, detail, /rejected|timeout|renderer-gone/.test(String(detail.reason ?? stage)) ? 'warn' : 'info')
  }

  step<T>(name: string, work: () => T): T {
    const attempt = this.attempt
    const startedAt = performance.now()
    this.pending.add(name)
    this.record('step.started', { step: name })
    const finish = (failed: boolean) => {
      // A late cleanup or save acknowledgement belongs to its original attempt.
      if (attempt !== this.attempt) return
      this.pending.delete(name)
      this.record('step.finished', { step: name, failed, stepElapsedMs: Math.round(performance.now() - startedAt) }, failed ? 'error' : 'info')
    }
    try {
      const result = work()
      if (isPromiseLike(result)) {
        return Promise.resolve(result).then(value => { finish(false); return value }, error => { finish(true); throw error }) as T
      }
      finish(false)
      return result
    } catch (error) { finish(true); throw error }
  }

  finish(outcome: 'cancelled' | 'exited' | 'forced-exit', attributes: Attributes = {}): void {
    this.record(outcome, attributes, outcome === 'forced-exit' ? 'error' : 'info')
    this.active = false
    clearTimeout(this.sampleTimer)
    this.sampleTimer = undefined
    this.closeWaits.clear()
    for (const timer of this.timers) clearTimeout(timer)
    this.timers = []
    // Keep forced-exit evidence until quit actually fires, or the next launch.
    if (outcome !== 'forced-exit') {
      try { this.ports.checkpoint?.(null) } catch { /* Best effort. */ }
    }
  }

  /** app.exit bypasses the SDK's will-quit handler. Bound even a broken transport. */
  async flush(timeoutMs = 1_000): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        Promise.resolve().then(() => this.ports.flush(timeoutMs)),
        new Promise<void>(resolve => { timer = setTimeout(resolve, timeoutMs) }),
      ])
    } catch { /* Network/SDK failure must not prevent exit. */ }
    finally { if (timer) clearTimeout(timer) }
  }

  private attributes(): Attributes {
    return { quitRunId: this.runId, quitAttempt: this.attempt, quitActive: this.active, quitSource: this.source,
      quitPhase: this.phase, quitElapsedMs: this.active ? Math.round(performance.now() - this.startedAt) : 0,
      phaseElapsedMs: this.active ? Math.round(performance.now() - this.phaseStartedAt) : 0,
      pendingSteps: [...this.pending].join(',') }
  }

  private checkpoint(): void {
    try { this.ports.checkpoint?.(this.attributes()) } catch { /* Disk failures cannot block quit. */ }
  }
}
