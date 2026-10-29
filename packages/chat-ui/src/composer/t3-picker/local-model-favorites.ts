import * as React from 'react'

const KEY = 'radius.chat.model-favorites.v1'
const CHANGED = 'radius:chat-model-favorites-changed'
let memory = '[]'
function snapshot() {
  try { return localStorage.getItem(KEY) ?? '[]' } catch { return memory }
}
function parse(raw: string): string[] {
  try {
    const value: unknown = JSON.parse(raw)
    return Array.isArray(value) ? value.filter((key): key is string => typeof key === 'string') : []
  } catch { return [] }
}
function subscribe(notify: () => void) {
  const storage = (event: StorageEvent) => { if (event.key === KEY || event.key === null) notify() }
  window.addEventListener('storage', storage)
  window.addEventListener(CHANGED, notify)
  return () => { window.removeEventListener('storage', storage); window.removeEventListener(CHANGED, notify) }
}
/** Standalone/browser previews only. Radius supplies host-owned favorites. */
export function useLocalModelFavorites() {
  const raw = React.useSyncExternalStore(subscribe, snapshot, () => '[]')
  return React.useMemo(() => parse(raw), [raw])
}
export function setLocalModelFavorite(key: string, favorite: boolean) {
  // Read at mutation time, rather than writing a component's stale snapshot.
  const keys = new Set(parse(snapshot()))
  if (favorite) keys.add(key)
  else keys.delete(key)
  memory = JSON.stringify([...keys])
  try { localStorage.setItem(KEY, memory) } catch { /* Keep this renderer usable without storage. */ }
  window.dispatchEvent(new Event(CHANGED))
}
