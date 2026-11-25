import { randomUUID } from 'node:crypto'

type Attributes = Record<string, string | number | boolean>
type Level = 'info' | 'warn' | 'error'
export type QuitDiagnosticPhase = 'idle' | 'confirmation' | 'saving' | 'hiding-windows' | 'voting' | 'cleaning' | 'ready'

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return value !== null && (typeof value === 'object' || typeof value === 'function')
    && 'then' in value && typeof value.then === 'function'
}

const numericFields = new Set(['windowId', 'webContentsId', 'rendererPid', 'mainPid', 'presentationHostId',
  'generation', 'replyGeneration', 'elapsedMs', 'exitCode', 'windowCount', 'visibleWindowCount', 'webContentsCount'])
const booleanFields = new Set(['pending', 'defaultPrevented', 'deferred', 'accepted', 'proceed',
  'appQuitRequested', 'updateRestartWindowCloseGuarded', 'skipped', 'flushed'])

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
  private readonly pending = new Set<string>()

  constructor(private readonly ports: {
    emit(event: string, attributes: Attributes, level: Level): void
    flush(timeoutMs: number): Promise<unknown> | undefined
    snapshot(): Attributes
    checkpoint?(attributes: Attributes | null): void
  }) {}

  begin(source = 'electron'): void {
    if (this.active) return
    this.active = true
    this.attempt++
    this.source = source
    this.startedAt = performance.now()
    this.pending.clear()
    this.setPhase('confirmation')
    for (const waitMs of [5_000, 15_000, 30_000]) {
      const timer = setTimeout(() => {
        this.record('watchdog', { waitMs }, 'warn')
        void this.flush()
      }, waitMs)
      timer.unref()
      this.timers.push(timer)
    }
  }

  setPhase(phase: QuitDiagnosticPhase): void {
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
    this.record('window', { ...quitDiagnosticAttributes(detail), windowEvent: event },
      /unresponsive|renderer-gone|rejected/.test(event) ? 'warn' : 'info')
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
