/**
 * Safely notify all listeners in a set, catching errors so one bad listener
 * doesn't break the rest.
 */
export function notifyListeners(listeners, payload, label = '[chat-core]') {
    for (const listener of listeners) {
        try {
            listener(payload);
        }
        catch (error) {
            console.warn(`${label} listener error`, error);
        }
    }
}
