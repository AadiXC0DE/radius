import type { BrowserHarnessPreviewResumeRequest, BrowserHarnessPreviewResumeResponse } from '@shared/browser-harness/preview-contracts'

export type PreviewResumeIdentity = Omit<BrowserHarnessPreviewResumeRequest, 'epoch'>

/** Document/turn/target epochs fence asynchronous replies; unknown stays closed. */
export class PreviewResumeGate {
  blocked = true
  private epoch = 0
  private visible = false
  private disposed = false
  private retry: ReturnType<typeof setTimeout> | null = null
  private identityKey: string | null = null

  constructor(private readonly deps: {
    read: () => PreviewResumeIdentity | null
    query: (request: BrowserHarnessPreviewResumeRequest) => Promise<BrowserHarnessPreviewResumeResponse | null>
    apply: (identity: PreviewResumeIdentity, response: BrowserHarnessPreviewResumeResponse) => void
    changed: (blocked: boolean) => void
    retryMs?: number
  }) {}

  setVisible(visible: boolean): void { this.visible = visible; this.refresh() }

  identityChanged(): void {
    if (JSON.stringify(this.deps.read()) !== this.identityKey) this.refresh()
  }

  refresh(): void {
    if (this.disposed) return
    if (this.retry) clearTimeout(this.retry)
    this.retry = null
    const epoch = ++this.epoch
    this.blocked = true
    this.deps.changed(true)
    const identity = this.deps.read()
    this.identityKey = JSON.stringify(identity)
    if (!this.visible || !identity) return
    const retryUnknown = () => {
      if (this.disposed || !this.visible || this.epoch !== epoch) return
      this.retry = setTimeout(() => { this.retry = null; this.refresh() }, this.deps.retryMs ?? 250)
    }
    void this.deps.query({ ...identity, epoch }).then(response => {
      if (this.disposed || !this.visible || this.epoch !== epoch
        || JSON.stringify(this.deps.read()) !== JSON.stringify(identity)) return
      // Null means scope/ownership was rejected, not transient geometry. Stay
      // closed until a new identity or lifecycle event, without retrying a dead turn.
      if (response === null) return
      if (response.epoch !== epoch || !response.revision
        || response.targets.length !== identity.targets.length
        || !identity.targets.every(id => response.targets.some(target => target.targetWebContentsId === id
          && typeof target.targetVisible === 'boolean'))) { retryUnknown(); return }
      this.deps.apply(identity, response)
      this.blocked = false
      this.deps.changed(false)
    }).catch(retryUnknown)
  }

  dispose(): void {
    this.disposed = true; ++this.epoch
    if (this.retry) clearTimeout(this.retry)
    this.retry = null; this.blocked = true; this.deps.changed(true)
  }
}
