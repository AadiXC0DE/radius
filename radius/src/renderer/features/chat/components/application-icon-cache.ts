import type { BrowserToolTargetInfo } from '@inspector/chat-core/agent/browser-harness'

// Shared by group preloading and mounted rows. Pending requests are shared too:
// opening a disclosure must not start an IPC request for every duplicate icon.
const cache = new Map<string, string | null>()
const inflight = new Map<string, Promise<string | null>>()
const listeners = new Map<string, Set<() => void>>()

export function applicationIconCacheKey(target: BrowserToolTargetInfo): string {
  return JSON.stringify([target.applicationId?.trim() ?? '', target.applicationName?.trim() ?? ''])
}

export function getApplicationIconSnapshot(key: string): string | null | undefined {
  return cache.get(key)
}

export function subscribeApplicationIcon(key: string, listener: () => void): () => void {
  const bucket = listeners.get(key) ?? new Set<() => void>()
  bucket.add(listener)
  listeners.set(key, bucket)
  return () => {
    bucket.delete(listener)
    if (bucket.size === 0) listeners.delete(key)
  }
}

function publish(key: string, value: string | null): void {
  if (cache.has(key) && cache.get(key) === value) return
  cache.set(key, value)
  listeners.get(key)?.forEach((listener) => listener())
}

export function markApplicationIconFailed(key: string): void {
  publish(key, null)
}

export function ensureApplicationIcon(target: BrowserToolTargetInfo): Promise<string | null> {
  const applicationId = target.applicationId?.trim() || undefined
  const applicationName = target.applicationName?.trim() || undefined
  if (!applicationId && !applicationName) return Promise.resolve(null)
  const key = applicationIconCacheKey({ applicationId, applicationName })
  if (cache.has(key)) return Promise.resolve(cache.get(key) ?? null)
  const pending = inflight.get(key)
  if (pending) return pending

  const request = Promise.resolve().then(async () => {
    const resolved = await window.browserShell?.resolveChatApplicationIcon?.({ applicationId, applicationName })
    return typeof resolved === 'string' && resolved.startsWith('data:image/png;base64,') ? resolved : null
  }).catch(() => null).then((resolved) => {
    publish(key, resolved)
    return resolved
  }).finally(() => {
    inflight.delete(key)
  })
  inflight.set(key, request)
  return request
}

export function preloadApplicationIcons(targets: readonly BrowserToolTargetInfo[]): void {
  for (const target of targets) void ensureApplicationIcon(target)
}
