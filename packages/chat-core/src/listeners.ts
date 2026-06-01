/**
 * Safely notify all listeners in a set, catching errors so one bad listener
 * doesn't break the rest.
 */
export function notifyListeners<T>(
  listeners: Set<(payload: T) => void> | Iterable<(payload: T) => void>,
  payload: T,
  label = '[chat-core]',
): void {
  for (const listener of listeners) {
    try {
      listener(payload)
    } catch (error) {
      console.warn(`${label} listener error`, error)
    }
  }
}
