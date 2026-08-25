import type { OpenUrlInTabRequest } from '@shared/tabs/open-url-in-tab'

const DEFAULT_MAX_PENDING_OPEN_URLS = 32

export type OpenUrlInTabCallback = (request: OpenUrlInTabRequest) => void

export function createPendingOpenUrlQueue(
  maxPending = DEFAULT_MAX_PENDING_OPEN_URLS,
): {
  receive: (request: OpenUrlInTabRequest | null | undefined) => void
  subscribe: (callback: OpenUrlInTabCallback) => () => void
} {
  const callbacks = new Set<OpenUrlInTabCallback>()
  const pendingRequests: OpenUrlInTabRequest[] = []
  const pendingLimit = Math.max(1, Math.floor(maxPending))

  return {
    receive: (request) => {
      if (!request?.url) return
      if (callbacks.size === 0) {
        pendingRequests.push(request)
        if (pendingRequests.length > pendingLimit) pendingRequests.shift()
        return
      }
      for (const callback of callbacks) callback(request)
    },
    subscribe: (callback) => {
      callbacks.add(callback)
      const pending = pendingRequests.splice(0)
      for (const request of pending) callback(request)
      return () => {
        callbacks.delete(callback)
      }
    },
  }
}
