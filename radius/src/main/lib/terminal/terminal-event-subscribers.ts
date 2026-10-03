import type { WebContents } from 'electron'

type Subscriber = {
  channels: Set<string>
  dispose: () => void
}

/** Own one lifecycle subscription per renderer, not one per terminal/channel. */
export class TerminalEventSubscribers {
  private readonly channels = new Map<string, Set<WebContents>>()
  private readonly subscribers = new Map<WebContents, Subscriber>()

  get(channel: string): ReadonlySet<WebContents> | undefined {
    return this.channels.get(channel)
  }

  subscribe(channel: string, target: WebContents): void {
    if (target.isDestroyed()) return
    let subscriber = this.subscribers.get(target)
    if (!subscriber) {
      const onDestroyed = () => this.remove(target)
      const onNavigation = (details: { isMainFrame: boolean; isSameDocument: boolean }) => {
        // A replaced document cannot run its renderer unsubscribe callbacks.
        if (details.isMainFrame && !details.isSameDocument) this.remove(target)
      }
      subscriber = {
        channels: new Set(),
        dispose: () => {
          target.removeListener('destroyed', onDestroyed)
          target.removeListener('did-start-navigation', onNavigation)
        },
      }
      this.subscribers.set(target, subscriber)
      target.once('destroyed', onDestroyed)
      target.on('did-start-navigation', onNavigation)
    }
    subscriber.channels.add(channel)
    let targets = this.channels.get(channel)
    if (!targets) {
      targets = new Set()
      this.channels.set(channel, targets)
    }
    targets.add(target)
  }

  unsubscribe(channel: string, target: WebContents): void {
    const targets = this.channels.get(channel)
    targets?.delete(target)
    if (targets?.size === 0) this.channels.delete(channel)
    const subscriber = this.subscribers.get(target)
    if (!subscriber) return
    subscriber.channels.delete(channel)
    if (subscriber.channels.size === 0) {
      this.subscribers.delete(target)
      subscriber.dispose()
    }
  }

  remove(target: WebContents): void {
    const subscriber = this.subscribers.get(target)
    if (!subscriber) return
    for (const channel of subscriber.channels) this.unsubscribe(channel, target)
  }
}
