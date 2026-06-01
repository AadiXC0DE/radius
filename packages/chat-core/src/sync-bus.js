/**
 * SyncBus — generic key-scoped pub/sub for cross-instance synchronization.
 *
 * Used by ChatSyncBus and other sync-style abstractions in chat-core.
 */
import { notifyListeners } from './listeners';
export class SyncBus {
    listeners = new Map();
    subscribe(key, listener) {
        let set = this.listeners.get(key);
        if (!set) {
            set = new Set();
            this.listeners.set(key, set);
        }
        set.add(listener);
        return () => {
            const existing = this.listeners.get(key);
            if (!existing)
                return;
            existing.delete(listener);
            if (existing.size === 0) {
                this.listeners.delete(key);
            }
        };
    }
    emit(key, payload) {
        const listeners = this.listeners.get(key);
        if (!listeners || listeners.size === 0)
            return;
        notifyListeners(listeners, payload, '[SyncBus]');
    }
    getListenerCount(key) {
        return this.listeners.get(key)?.size ?? 0;
    }
    hasListeners(key) {
        return this.getListenerCount(key) > 0;
    }
    clear() {
        this.listeners.clear();
    }
}
