import type { WebContents } from 'electron'

/** Event-driven cold-Space readiness. Page load alone precedes native attach. */
export class NativeShellReadiness {
  private readonly attached = new WeakSet<WebContents>()
  private readonly pending = new Map<WebContents, Set<(error?: Error) => void>>()

  markAttached(sender: WebContents): void {
    this.attached.add(sender)
    for (const finish of this.pending.get(sender) ?? []) finish()
  }

  markDetached(sender: WebContents): void { this.attached.delete(sender) }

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
      const timer = setTimeout(() => finish(new Error('The Space sidebar did not finish opening. Try again.')), 30_000)
      const callbacks = this.pending.get(sender) ?? new Set()
      callbacks.add(finish)
      this.pending.set(sender, callbacks)
      sender.once('destroyed', destroyed)
    })
  }
}
