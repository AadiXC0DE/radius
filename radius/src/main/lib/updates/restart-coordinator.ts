/** One non-destructive restart transaction for every Space/window. No Electron
 * dependency here: native preflight, persistence, and presentation are ports. */
export type RestartPhase = 'confirm' | 'preparing' | 'attention' | 'stalled' | 'approved' | 'cancelled' | 'failed'
export type RestartAction = 'accept' | 'cancel' | 'dismiss'
export type RestartView = {
  phase: RestartPhase
  revision: number
  version?: string
  blockers: string[]
  detail?: string
}
export interface RestartWindow {
  id: number
  label: string
  prepare(): Promise<boolean>
  valid(): boolean
  cancel(): void
}

export class RestartCoordinator {
  private view: RestartView | null = null
  private windows: RestartWindow[] = []
  private pending = new Map<string, (accept: boolean) => void>()
  private waiting = new Set<number>()
  private discardApproved = false
  private generation = 0
  private revision = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private result: Promise<boolean> | null = null
  private resolve: ((accepted: boolean) => void) | null = null
  private persist: ((signal: AbortSignal) => Promise<void>) | null = null
  private abort = new AbortController()

  constructor(private readonly ports: {
    publish(view: RestartView | null): void
    unchanged(windows: readonly RestartWindow[]): boolean
    stallMs?: number
  }) {}

  get active(): boolean { return this.view !== null }
  get committing(): boolean { return this.view?.phase === 'approved' }
  snapshot(): RestartView | null { return this.view ? { ...this.view, blockers: [...this.view.blockers] } : null }

  start(windows: RestartWindow[], persist: (signal: AbortSignal) => Promise<void>, version?: string): Promise<boolean> {
    if (this.result) return this.result
    this.windows = windows
    this.persist = persist
    this.discardApproved = false
    this.abort = new AbortController()
    ++this.generation
    this.result = new Promise(resolve => { this.resolve = resolve })
    const result = this.result
    this.setView('confirm', [], undefined, version)
    return result
  }

  action(action: RestartAction, revision: number): void {
    if (!this.view || revision !== this.view.revision) return
    if (this.view.phase === 'approved') return // installer handoff is irreversible
    if (this.view.phase === 'cancelled' || this.view.phase === 'failed') {
      this.dismiss()
      return
    }
    if (action !== 'accept') { this.stop('cancelled'); return }
    if (this.view.phase === 'confirm') {
      void this.prepare(++this.generation)
    } else if (this.view.phase === 'attention') {
      // The modal explicitly asks permission to discard in ALL tabs, including
      // further native beforeunload requests in this same document cohort.
      this.discardApproved = true
      const pending = [...this.pending.values()]
      this.pending.clear()
      this.setView('preparing')
      this.armStallTimer()
      for (const reply of pending) reply(true)
    } else if (this.view.phase === 'stalled') {
      this.setView('preparing')
      this.armStallTimer()
    }
  }

  /** Intercepts only unload prompts belonging to this restart's window cohort.
   * Navigation/reload prompts never acquire global discard permission. */
  requestUnload(windowId: number, key: string, label: string, signal?: AbortSignal): Promise<boolean> | null {
    if (!this.view || !this.windows.some(w => w.id === windowId)) return null
    if (signal?.aborted || !['preparing', 'attention', 'stalled'].includes(this.view.phase)) return Promise.resolve(false)
    if (this.discardApproved) return Promise.resolve(true)
    if (this.pending.has(key)) return Promise.resolve(false)
    clearTimeout(this.timer)
    const result = new Promise<boolean>(resolve => {
      const finish = (accepted: boolean) => {
        signal?.removeEventListener('abort', aborted)
        this.pending.delete(key)
        resolve(accepted)
      }
      const aborted = () => { finish(false); this.stop('failed', 'A tab changed while preparing. Nothing was closed. Try again.') }
      this.pending.set(key, finish)
      signal?.addEventListener('abort', aborted, { once: true })
    })
    this.setView('attention', [...new Set([...this.view.blockers, label])])
    return result
  }

  fail(detail: string): void { if (this.view) this.stop('failed', detail) }

  private async prepare(generation: number): Promise<void> {
    this.waiting = new Set(this.windows.map(w => w.id))
    this.setView('preparing')
    this.armStallTimer()
    try {
      const accepted = await Promise.all(this.windows.map(async window => {
        const ok = await window.prepare()
        if (generation === this.generation) this.waiting.delete(window.id)
        if (!ok && generation === this.generation) this.stop('failed', `${window.label} could not prepare to close. Nothing was closed.`)
        return ok
      }))
      if (generation !== this.generation) return
      if (accepted.some(ok => !ok) || !this.valid()) throw new Error('The workspace changed. Nothing was closed. Try again.')
      await this.persist?.(this.abort.signal)
      if (generation !== this.generation) return
      if (!this.valid()) throw new Error('A tab changed while saving. Nothing was closed. Try again.')
      clearTimeout(this.timer)
      this.setView('approved')
      this.resolve?.(true)
      this.resolve = null
    } catch (error) {
      if (generation === this.generation) this.stop('failed', error instanceof Error ? error.message : 'Unable to prepare the restart. Nothing was closed.')
    }
  }

  private valid(): boolean { return this.ports.unchanged(this.windows) && this.windows.every(w => w.valid()) }

  private armStallTimer(): void {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      if (this.view?.phase !== 'preparing') return
      const labels = this.windows.filter(w => this.waiting.has(w.id)).map(w => w.label)
      this.setView('stalled', labels, labels.length ? 'These Spaces have not finished checking their tabs.' : 'Radius is still saving your workspace.')
    }, this.ports.stallMs ?? 10_000)
  }

  private stop(phase: 'cancelled' | 'failed', detail?: string): void {
    ++this.generation
    this.abort.abort()
    clearTimeout(this.timer)
    // Retire JS replies before native cancellation can deliver late callbacks.
    const pending = [...this.pending.values()]
    this.pending.clear()
    this.setView(phase, [], detail)
    for (const reply of pending) reply(false)
    for (const window of this.windows) {
      try { window.cancel() } catch { /* a destroyed window cannot retain a vote */ }
    }
    this.resolve?.(false)
    this.resolve = null
  }

  dismiss(): void {
    if (this.view && !['cancelled', 'failed', 'approved'].includes(this.view.phase)) this.stop('cancelled')
    clearTimeout(this.timer)
    this.view = null
    this.result = null
    this.windows = []
    this.persist = null
    this.ports.publish(null)
  }

  private setView(phase: RestartPhase, blockers: string[] = [], detail?: string, version = this.view?.version): void {
    this.view = { phase, revision: ++this.revision, version, blockers, detail }
    this.ports.publish(this.view)
  }
}
