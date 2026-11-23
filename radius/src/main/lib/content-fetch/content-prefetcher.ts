/**
 * Speculative tab pre-extraction — port of Dia's `ContentPrefetcher`.
 *
 * Trigger today: a loaded web page is on screen beside a chat that is given
 * page content (`chat-context`). The other reasons are reserved.
 *
 * Uses a small priority queue + concurrency cap so foreground work
 * always wins. The actual fetch is delegated to a caller-provided
 * `dispatch` so this module stays free of Electron / IPC deps.
 */

import { tabContextDebugLog } from './debug-log.ts'

export type PrefetchPriority = 'foreground' | 'background' | 'speculative'

export interface PrefetchJob {
  url: string
  partition: string
  reason: 'tab-focus' | 'chat-context' | 'chat-history' | 'composer-keystroke' | 'manual'
  priority: PrefetchPriority
  /** Caller-supplied dispatcher; must not throw to the prefetcher. */
  dispatch: () => Promise<void>
}

export interface PrefetcherOptions {
  /** Max concurrent in-flight jobs. Defaults to 2. */
  concurrency?: number
  /**
   * Drop new jobs older than this many ms (caller-supplied) so a stale
   * prefetch queue doesn't tie up the limiter when the user has long
   * since closed the relevant tabs.
   */
  staleMs?: number
}

interface QueuedJob {
  job: PrefetchJob
  enqueuedAt: number
  resolve: () => void
  reject: (err: Error) => void
}

const PRIORITY_RANK: Record<PrefetchPriority, number> = {
  foreground: 0,
  background: 1,
  speculative: 2,
}

export class ContentPrefetcher {
  private queue: QueuedJob[] = []
  private inflight = 0
  private concurrency: number
  private staleMs: number
  private dedupe = new Set<string>()

  constructor(options: PrefetcherOptions = {}) {
    this.concurrency = options.concurrency ?? 2
    this.staleMs = options.staleMs ?? 30_000
  }

  enqueue(job: PrefetchJob): Promise<void> {
    const key = `${job.partition}|${job.url}`
    if (this.dedupe.has(key)) {
      tabContextDebugLog('[PREFETCH] dedup', key)
      return Promise.resolve()
    }
    this.dedupe.add(key)
    return new Promise<void>((resolve, reject) => {
      this.queue.push({ job, enqueuedAt: Date.now(), resolve, reject })
      this.queue.sort((a, b) => PRIORITY_RANK[a.job.priority] - PRIORITY_RANK[b.job.priority])
      tabContextDebugLog(
        '[PREFETCH] enqueue',
        job.url,
        'reason=',
        job.reason,
        'priority=',
        job.priority,
        'queued=',
        this.queue.length,
      )
      this.tryRun()
    })
  }

  private tryRun(): void {
    while (this.inflight < this.concurrency && this.queue.length > 0) {
      const queued = this.queue.shift()
      if (!queued) break
      const age = Date.now() - queued.enqueuedAt
      if (age > this.staleMs) {
        tabContextDebugLog('[PREFETCH] dropping stale job url=', queued.job.url, 'age=', age)
        queued.resolve()
        this.dedupe.delete(`${queued.job.partition}|${queued.job.url}`)
        continue
      }
      this.inflight += 1
      const key = `${queued.job.partition}|${queued.job.url}`
      ;(async () => {
        try {
          await queued.job.dispatch()
          queued.resolve()
        } catch (err) {
          queued.reject(err instanceof Error ? err : new Error(String(err)))
        } finally {
          this.inflight -= 1
          this.dedupe.delete(key)
          this.tryRun()
        }
      })()
    }
  }

  drain(): void {
    for (const queued of this.queue) {
      queued.resolve()
    }
    this.queue = []
    this.dedupe.clear()
  }

  get inFlight(): number {
    return this.inflight
  }

  get queued(): number {
    return this.queue.length
  }

  setConcurrency(next: number): void {
    if (Number.isFinite(next) && next > 0) {
      this.concurrency = next
      this.tryRun()
    }
  }
}

let singleton: ContentPrefetcher | null = null

export function getContentPrefetcher(): ContentPrefetcher {
  if (!singleton) singleton = new ContentPrefetcher()
  return singleton
}

export function resetContentPrefetcher(): void {
  singleton?.drain()
  singleton = null
}
