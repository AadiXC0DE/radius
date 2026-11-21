import type { WebContents } from 'electron'

/** The page never asked for its sidebar within the startup bound. The browser
 * shell is not mounted yet (sign-in or first-run screens come first), so
 * nothing failed: the page reports readiness when it attaches later. */
export class NativeShellNotRequestedError extends Error {
  constructor() {
    // Same wording as a failed attach: a caller that shows it sees no change.
    super('The Space sidebar did not finish opening. Try again.')
    this.name = 'NativeShellNotRequestedError'
  }
}

/** Event-driven cold-Space readiness. Page load alone precedes native attach. */
export class NativeShellReadiness {
  private readonly attached = new WeakSet<WebContents>()
  private readonly requested = new WeakSet<WebContents>()
  private readonly everAttached = new WeakSet<WebContents>()
  private readonly pending = new Map<WebContents, Set<(error?: Error) => void>>()

  /** The page's browser shell is mounted and has asked to attach. */
  markRequested(sender: WebContents): void { this.requested.add(sender) }

  markAttached(sender: WebContents): void {
    this.requested.add(sender)
    this.attached.add(sender)
    this.everAttached.add(sender)
    for (const finish of this.pending.get(sender) ?? []) finish()
  }

  /** `requested` is kept: an attach that was asked for and then failed also
   * detaches, and must still time out as a failure. */
  markDetached(sender: WebContents): void { this.attached.delete(sender) }

  /** Whether this page has ever had a browser shell. A reload detaches the
   * shell for a moment, but the page still owns tab and layout state. */
  hasEverAttached(sender: WebContents): boolean { return this.everAttached.has(sender) }

  wait(sender: WebContents): Promise<void> {
    if (sender.isDestroyed()) return Promise.reject(new Error('Space was closed before its sidebar was ready.'))
    if (this.attached.has(sender)) return Promise.resolve()
    return new Promise((resolve, reject) => {
      const finish = (error?: Error) => {
        clearTimeout(timer)
        sender.removeListener('destroyed', destroyed)
        const callbacks = this.pending.get(sender)
        callbacks?.delete(finish)
        if (!callbacks?.size) this.pending.delete(sender)
        if (error) reject(error); else resolve()
      }
      const destroyed = () => finish(new Error('Space was closed before its sidebar was ready.'))
      // Startup failure bound, never an animation or input delay.
      const timer = setTimeout(() => finish(this.requested.has(sender)
        ? new Error('The Space sidebar did not finish opening. Try again.')
        : new NativeShellNotRequestedError()), 30_000)
      const callbacks = this.pending.get(sender) ?? new Set()
      callbacks.add(finish)
      this.pending.set(sender, callbacks)
      sender.once('destroyed', destroyed)
    })
  }
}
