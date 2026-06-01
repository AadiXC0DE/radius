/**
 * SyncBus — generic key-scoped pub/sub for cross-instance synchronization.
 *
 * Used by ChatSyncBus and other sync-style abstractions in chat-core.
 */

import { notifyListeners } from './listeners'

export class SyncBus<TPayload> {
  private listeners = new Map<string, Set<(payload: TPayload) => void>>()

  subscribe(key: string, listener: (payload: TPayload) => void): () => void {
    let set = this.listeners.get(key)
    if (!set) {
      set = new Set()
      this.listeners.set(key, set)
    }

    set.add(listener)

    return () => {
      const existing = this.listeners.get(key)
      if (!existing) return
      existing.delete(listener)
      if (existing.size === 0) {
        this.listeners.delete(key)
      }
    }
  }

  emit(key: string, payload: TPayload): void {
    const listeners = this.listeners.get(key)
    if (!listeners || listeners.size === 0) return
    notifyListeners(listeners, payload, '[SyncBus]')
  }

  getListenerCount(key: string): number {
    return this.listeners.get(key)?.size ?? 0
  }

  hasListeners(key: string): boolean {
    return this.getListenerCount(key) > 0
  }

  clear(): void {
    this.listeners.clear()
  }
}
