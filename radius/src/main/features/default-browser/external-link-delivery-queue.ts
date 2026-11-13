/** URL intents are durable commands, unlike latest-wins Space selection. */
export class ExternalLinkDeliveryQueue {
  private readonly pending = new Map<number, Promise<void>>()

  enqueue(hostWindowId: number, deliver: () => Promise<void>): Promise<void> {
    const previous = this.pending.get(hostWindowId)
    // A failed/closed destination must not poison subsequent links. Different
    // physical windows remain independent; only one host's deliveries serialize.
    const current = previous ? previous.catch(() => {}).then(deliver) : Promise.resolve().then(deliver)
    this.pending.set(hostWindowId, current)
    const release = () => {
      if (this.pending.get(hostWindowId) === current) this.pending.delete(hostWindowId)
    }
    void current.then(release, release)
    return current
  }
}
