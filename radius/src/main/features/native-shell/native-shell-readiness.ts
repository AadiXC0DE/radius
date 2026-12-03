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

/** Why an attach request was turned away. Fixed identifiers only. */
export const NATIVE_SHELL_ATTACH_REFUSALS = [
  'source-unavailable', 'missing-shell-id', 'viewport-api-unavailable', 'geometry-unavailable',
  'shell-owned-by-another-page', 'initial-geometry-pending', 'bridge-show-failed',
  'space-presentation-failed', 'threw',
] as const
export type NativeShellAttachRefusal = typeof NATIVE_SHELL_ATTACH_REFUSALS[number]

/** The page asked for its sidebar and no attach completed within the startup
 * bound. Carries how often it asked and why the last request was turned away,
 * so the failure says which step to look at. */
export class NativeShellAttachTimeoutError extends Error {
  constructor(readonly attachRequests: number, readonly lastRefusal?: NativeShellAttachRefusal) {
    super('The Space sidebar did not finish opening. Try again.')
    this.name = 'NativeShellAttachTimeoutError'
  }
}

/** Event-driven cold-Space readiness. Page load alone precedes native attach. */
export class NativeShellReadiness {
  private readonly attached = new WeakSet<WebContents>()
  private readonly requested = new WeakSet<WebContents>()
  private readonly everAttached = new WeakSet<WebContents>()
  /** Requests since the last successful attach, and the last refusal among them. */
  private readonly attempts = new WeakMap<WebContents, { requests: number; lastRefusal?: NativeShellAttachRefusal }>()
  private readonly pending = new Map<WebContents, Set<(error?: Error) => void>>()

  /** The page's browser shell is mounted and has asked to attach. */
  markRequested(sender: WebContents): void {
    this.requested.add(sender)
    const attempt = this.attempts.get(sender) ?? { requests: 0 }
    attempt.requests += 1
    // A request that is neither refused nor attached leaves no reason behind.
    attempt.lastRefusal = undefined
    this.attempts.set(sender, attempt)
  }

  /** The attach request in progress was turned away. */
  markRefused(sender: WebContents, reason: NativeShellAttachRefusal): void {
    const attempt = this.attempts.get(sender)
    if (attempt) attempt.lastRefusal = reason
  }

  markAttached(sender: WebContents): void {
    this.requested.add(sender)
    this.attached.add(sender)
    this.everAttached.add(sender)
    this.attempts.delete(sender)
    for (const finish of this.pending.get(sender) ?? []) finish()
  }

  /** `requested` is kept: an attach that was asked for and then failed also
   * detaches, and must still time out as a failure. */
  markDetached(sender: WebContents): void { this.attached.delete(sender) }

  /** Whether this page has ever had a browser shell. A reload detaches the
   * shell for a moment, but the page still owns tab and layout state. */
  hasEverAttached(sender: WebContents): boolean { return this.everAttached.has(sender) }

  isAttached(sender: WebContents): boolean { return this.attached.has(sender) }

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
      const timer = setTimeout(() => {
        const attempt = this.attempts.get(sender)
        finish(this.requested.has(sender)
          ? new NativeShellAttachTimeoutError(attempt?.requests ?? 0, attempt?.lastRefusal)
          : new NativeShellNotRequestedError())
      }, 30_000)
      const callbacks = this.pending.get(sender) ?? new Set()
      callbacks.add(finish)
      this.pending.set(sender, callbacks)
      sender.once('destroyed', destroyed)
    })
  }
}
