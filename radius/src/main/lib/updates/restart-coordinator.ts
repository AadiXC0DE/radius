/** One explicit, app-wide force-restart decision. Persistence is best effort;
 * an unresponsive Space cannot veto the restart after the user consents. */
export type RestartView = { phase: 'confirm' | 'approved'; revision: number; version?: string }
export type RestartAction = 'accept' | 'cancel' | 'dismiss'

export class RestartCoordinator {
  private view: RestartView | null = null
  private revision = 0
  private generation = 0
  private ready = false
  private result: Promise<boolean> | null = null
  private resolve: ((accepted: boolean) => void) | null = null
  private persist: ((signal: AbortSignal) => Promise<void>) | null = null
  private abort = new AbortController()

  constructor(private readonly ports: {
    publish(view: RestartView | null): void
    persistMs?: number
    reportSaveFailure?(error: unknown): void
  }) {}

  get active(): boolean { return this.view !== null }
  get committing(): boolean { return this.view?.phase === 'approved' && this.ready }
  snapshot(): RestartView | null { return this.view ? { ...this.view } : null }

  start(persist: (signal: AbortSignal) => Promise<void>, version?: string): Promise<boolean> {
    if (this.result) return this.result
    this.persist = persist
    this.ready = false
    this.abort = new AbortController()
    ++this.generation
    this.result = new Promise(resolve => { this.resolve = resolve })
    const result = this.result
    this.view = { phase: 'confirm', revision: ++this.revision, version }
    this.ports.publish(this.view)
    return result
  }

  action(action: RestartAction, revision: number): void {
    if (!this.view || revision !== this.view.revision || this.view.phase === 'approved') return
    if (action !== 'accept') { this.dismiss(); return }
    const persist = this.persist
    if (!persist) { this.dismiss(); return }
    // Consent is final: dismiss the unchanged warning, never replace it with
    // progress, a second discard question, Wait, or a cancellation result.
    this.view = { ...this.view, phase: 'approved' }
    this.ports.publish(this.view)
    void this.prepare(this.generation, this.abort, persist)
  }

  private async prepare(generation: number, abort: AbortController,
    persist: (signal: AbortSignal) => Promise<void>): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        Promise.resolve().then(() => persist(abort.signal)),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            abort.abort()
            reject(new Error('Workspace save deadline reached; continuing the confirmed restart.'))
          }, this.ports.persistMs ?? 6_000)
        }),
      ])
    } catch (error) {
      try { this.ports.reportSaveFailure?.(error) } catch { /* diagnostics are best effort */ }
    } finally {
      clearTimeout(timer)
    }
    if (generation !== this.generation) return
    this.ready = true
    this.resolve?.(true)
    this.resolve = null
  }

  /** Installer failure releases ownership; it must not create another warning. */
  fail(_detail: string): void { this.dismiss() }

  dismiss(): void {
    ++this.generation
    this.abort.abort()
    this.resolve?.(false)
    this.resolve = null
    this.view = null
    this.ready = false
    this.result = null
    this.persist = null
    this.ports.publish(null)
  }
}
