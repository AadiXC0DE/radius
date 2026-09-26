// Icon resolution is optional presentation work. Bound both retained artwork
// and admitted work, including requests waiting for an OS/IPC lookup slot.
export const APPLICATION_ICON_CACHE_LIMIT = 256
export const APPLICATION_ICON_CONCURRENCY = 4
export const APPLICATION_ICON_PENDING_LIMIT = 256
export const APPLICATION_ICON_FAILURE_TTL_MS = 30_000

type Entry = { value: string | null; expiresAt: number }

export class ApplicationIconCache {
  private readonly entries = new Map<string, Entry>()
  private readonly inflight = new Map<string, Promise<string | null>>()
  private readonly queue: Array<() => void> = []
  private active = 0

  constructor(private readonly onResult?: (key: string, value: string | null) => void) {}

  // Snapshot reads must be stable and side-effect free. An expired miss can
  // remain visible while the next resolve() retries it, without a loading flash.
  peek(key: string): string | null | undefined {
    return this.entries.get(key)?.value
  }

  private get(key: string): string | null | undefined {
    const entry = this.entries.get(key)
    if (!entry) return undefined
    if (entry.expiresAt <= Date.now()) {
      this.entries.delete(key)
      return undefined
    }
    this.entries.delete(key)
    this.entries.set(key, entry)
    return entry.value
  }

  set(key: string, value: string | null): void {
    this.entries.delete(key)
    this.entries.set(key, {
      value,
      expiresAt: value === null ? Date.now() + APPLICATION_ICON_FAILURE_TTL_MS : Infinity,
    })
    while (this.entries.size > APPLICATION_ICON_CACHE_LIMIT) {
      const oldest = this.entries.keys().next().value
      if (oldest === undefined) break
      this.entries.delete(oldest)
    }
    this.onResult?.(key, value)
  }

  resolve(key: string, load: () => Promise<string | null>): Promise<string | null> {
    const cached = this.get(key)
    if (cached !== undefined) return Promise.resolve(cached)
    const existing = this.inflight.get(key)
    if (existing) return existing

    if (this.inflight.size >= APPLICATION_ICON_PENDING_LIMIT) {
      // Do not move an unbounded cache into an unbounded queue. Saturation is
      // a temporary miss, retriable under the same policy as an OS failure.
      this.set(key, null)
      return Promise.resolve(null)
    }

    let complete!: (value: string | null) => void
    const pending = new Promise<string | null>((resolve) => { complete = resolve })
    this.inflight.set(key, pending)
    const start = () => {
      this.active += 1
      void Promise.resolve().then(load).catch(() => null).then((value) => {
        try {
          this.set(key, value)
        } finally {
          this.inflight.delete(key)
          this.active -= 1
          complete(value)
          this.queue.shift()?.()
        }
      })
    }
    if (this.active < APPLICATION_ICON_CONCURRENCY) start()
    else this.queue.push(start)
    return pending
  }
}
