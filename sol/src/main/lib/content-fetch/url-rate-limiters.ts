/**
 * Per-URL-pattern rate limiter — port of Dia's `URLRateLimiters`. Avoids
 * hammering a domain with concurrent extracts when the prefetcher and
 * the user attach the same tab in quick succession.
 */

import { tabContextDebugLog } from './debug-log.ts'

interface BucketState {
  pattern: RegExp
  /** Max requests in `windowMs`. */
  limit: number
  windowMs: number
  /** Timestamps (ms) of recent grants in the current window. */
  recent: number[]
  /** True if the pattern is on the deny list (always rejected). */
  denied?: boolean
}

export interface RateLimiterOptions {
  /** RegExp the URL must match. */
  pattern: RegExp
  /** Max grants per window. */
  limit: number
  /** Window length in ms. */
  windowMs: number
  /** When true, every URL matching `pattern` is rejected outright. */
  denied?: boolean
}

export class URLRateLimiters {
  private buckets: BucketState[] = []

  configure(options: RateLimiterOptions[]): void {
    this.buckets = options.map((opt) => ({
      pattern: opt.pattern,
      limit: opt.limit,
      windowMs: opt.windowMs,
      recent: [],
      denied: opt.denied,
    }))
  }

  /**
   * Try to acquire a slot for `url`. Returns `{ ok: true }` on grant,
   * `{ ok: false, reason }` on reject. Mirrors Dia's
   * "Domain blocked for scrapes" error string.
   */
  tryAcquire(url: string): { ok: true } | { ok: false; reason: string } {
    const now = Date.now()
    for (const bucket of this.buckets) {
      if (!bucket.pattern.test(url)) continue
      if (bucket.denied) {
        tabContextDebugLog('[URL] denied', url, 'pattern=', bucket.pattern.source)
        return { ok: false, reason: 'Domain blocked for scrapes' }
      }
      bucket.recent = bucket.recent.filter((ts) => now - ts < bucket.windowMs)
      if (bucket.recent.length >= bucket.limit) {
        const retryAfterMs = bucket.windowMs - (now - bucket.recent[0])
        tabContextDebugLog(
          '[URL] rate-limited',
          url,
          'pattern=',
          bucket.pattern.source,
          'retryMs=',
          retryAfterMs,
        )
        return { ok: false, reason: `Domain blocked for scrapes (retry in ${retryAfterMs}ms)` }
      }
      bucket.recent.push(now)
      return { ok: true }
    }
    return { ok: true }
  }

  reset(): void {
    for (const bucket of this.buckets) {
      bucket.recent = []
    }
  }
}

let singleton: URLRateLimiters | null = null

export function getURLRateLimiters(): URLRateLimiters {
  if (!singleton) {
    singleton = new URLRateLimiters()
    // Defaults — conservative, can be tightened per-domain via configure().
    singleton.configure([
      { pattern: /./, limit: 30, windowMs: 1000 },
    ])
  }
  return singleton
}
