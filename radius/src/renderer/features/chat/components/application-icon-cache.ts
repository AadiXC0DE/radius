import type { BrowserToolTargetInfo } from '@inspector/chat-core/agent/browser-harness'
import { ApplicationIconCache } from '@shared/chat/application-icon-cache'
import { applicationIconRequestKey, normalizeApplicationIconRequest } from '@shared/chat/application-icons'

// Shared by group preloading and mounted rows. Pending requests are shared too:
// opening a disclosure must not start an IPC request for every duplicate icon.
const cache = new ApplicationIconCache(publish)
// These snapshots belong only to currently mounted rows, not transcript history.
// Cache eviction must not change a mounted row's snapshot back to a placeholder.
const subscriptions = new Map<string, {
  value: string | null | undefined
  listeners: Set<() => void>
}>()

export function applicationIconCacheKey(target: BrowserToolTargetInfo): string {
  return applicationIconRequestKey(target)
}

export function getApplicationIconSnapshot(key: string): string | null | undefined {
  const subscription = subscriptions.get(key)
  return subscription ? subscription.value : cache.peek(key)
}

export function subscribeApplicationIcon(key: string, listener: () => void): () => void {
  const subscription = subscriptions.get(key) ?? { value: cache.peek(key), listeners: new Set<() => void>() }
  subscription.listeners.add(listener)
  subscriptions.set(key, subscription)
  return () => {
    subscription.listeners.delete(listener)
    if (subscription.listeners.size === 0) {
      subscriptions.delete(key)
      // Retain recently visible artwork for re-expansion, within the same cap.
      // Never extend a failed lookup's TTL just because its row unmounted.
      if (subscription.value) cache.set(key, subscription.value)
    }
  }
}

function publish(key: string, value: string | null): void {
  const subscription = subscriptions.get(key)
  if (!subscription || subscription.value === value) return
  subscription.value = value
  subscription.listeners.forEach((listener) => listener())
}

export function markApplicationIconFailed(key: string): void {
  cache.set(key, null)
}

export function ensureApplicationIcon(target: BrowserToolTargetInfo): Promise<string | null> {
  const { applicationId, applicationName } = normalizeApplicationIconRequest(target)
  if (!applicationId && !applicationName) return Promise.resolve(null)
  const key = applicationIconCacheKey({ applicationId, applicationName })
  const mounted = subscriptions.get(key)?.value
  if (mounted) return Promise.resolve(mounted)
  return cache.resolve(key, async () => {
    const resolved = await window.browserShell?.resolveChatApplicationIcon?.({ applicationId, applicationName })
    return typeof resolved === 'string' && resolved.startsWith('data:image/png;base64,') ? resolved : null
  })
}

export function preloadApplicationIcons(targets: readonly BrowserToolTargetInfo[]): void {
  for (const target of targets) void ensureApplicationIcon(target)
}
