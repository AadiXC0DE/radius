import type { BrowserTelemetryEvent, BrowserTelemetryProperties } from '@inspector/contracts'

export type BrowserTelemetryDeliveryResult = 'sent' | 'retry' | 'rejected' | 'unauthenticated'
export type BrowserTelemetryDeliveryHealth = { reason: 'overflow' | 'expired' | 'rejected' | 'unauthenticated'; dropped: number; queued: number }
type Event = { event: BrowserTelemetryEvent; properties: BrowserTelemetryProperties }

/** Bounded in-memory queue. Stable payloads (ID and occurrence time) survive
 * retries; restart loss is deliberate and part of the monitoring contract. */
export function createBrowserTelemetryDelivery(options: {
  send: (item: Event) => Promise<BrowserTelemetryDeliveryResult>
  health: (health: BrowserTelemetryDeliveryHealth) => void
  capacity?: number
  maxAttempts?: number
  retryMs?: number
}) {
  const queue: Array<Event & { attempts: number }> = []
  const ids = new Set<string>()
  let draining = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const health = (reason: BrowserTelemetryDeliveryHealth['reason']) => {
    try { options.health({ reason, dropped: 1, queued: queue.length }) } catch { /* best effort */ }
  }
  const remove = () => { const item = queue.shift(); if (item) ids.delete(item.properties.event_id) }
  const drain = async () => {
    if (draining) return
    draining = true
    try {
      while (queue.length) {
        const item = queue[0]
        let result: BrowserTelemetryDeliveryResult
        try { result = await options.send(item) } catch { result = 'retry' }
        item.attempts += 1
        if (result === 'retry' && item.attempts < (options.maxAttempts ?? 4)) {
          timer = setTimeout(() => { timer = undefined; void drain() }, (options.retryMs ?? 1_000) * 2 ** (item.attempts - 1))
          timer.unref?.()
          return
        }
        remove()
        if (result !== 'sent') health(result === 'retry' ? 'expired' : result)
      }
    } finally { draining = false }
  }
  return {
    enqueue(item: Event): void {
      if (ids.has(item.properties.event_id)) return
      if (queue.length >= (options.capacity ?? 256)) { health('overflow'); return }
      // Payload is already normalized; never retain inputs or auth tokens.
      queue.push({ event: item.event, properties: { ...item.properties }, attempts: 0 })
      ids.add(item.properties.event_id)
      if (!timer) void drain()
    },
    size: () => queue.length,
  }
}
