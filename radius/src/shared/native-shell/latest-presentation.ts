/** Coalesce presentation while a newly created document prepares. Native tab
 * membership stays authoritative; only the latest requested shell may paint.
 * Closing/navigating away supersedes a wait immediately. */
export class LatestPresentation<T> {
  private generation = 0
  private disposed = false

  constructor(
    private readonly prepare: (state: T) => readonly Promise<unknown>[],
    private readonly present: (state: T) => boolean,
    private readonly onDeferredFailure: (result: 'rejected' | 'error') => void = () => {},
  ) {}

  submit(state: T): boolean {
    if (this.disposed) return false
    const generation = ++this.generation
    const pending = this.prepare(state)
    if (!pending.length) return this.present(state)
    void Promise.allSettled(pending).then(() => {
      if (this.disposed || generation !== this.generation) return
      try {
        if (!this.present(state)) this.onDeferredFailure('rejected')
      } catch {
        this.onDeferredFailure('error')
      }
    })
    return true
  }

  dispose(): void {
    this.disposed = true
    this.generation++
  }
}
