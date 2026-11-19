import type { BrowserWindow } from 'electron'

// Keyed by the physical presentation host, not a Profile/Space runtime: the
// active imported runtime can change while the same NUX still covers it.
const hosts = new WeakMap<BrowserWindow, { leases: number; listeners: Set<() => void> }>()

function state(host: BrowserWindow) {
  let value = hosts.get(host)
  if (!value) {
    value = { leases: 0, listeners: new Set() }
    hosts.set(host, value)
  }
  return value
}

export function browserPromptsSuppressed(host: BrowserWindow): boolean {
  return (hosts.get(host)?.leases ?? 0) > 0
}

// Subscribe only browser-owned presenters. NUX's own OAuth, folder-access and
// keychain dialogs must remain usable. No permission decision is stored here.
export function onBrowserPromptsSuppressed(host: BrowserWindow, dismiss: () => void): () => void {
  const entry = state(host)
  entry.listeners.add(dismiss)
  return () => { entry.listeners.delete(dismiss) }
}

export function suppressBrowserPrompts(host: BrowserWindow): () => void {
  const entry = state(host)
  entry.leases++
  let released = false
  const release = () => {
    if (released) return
    released = true
    entry.leases--
    host.removeListener('closed', release)
  }
  host.once('closed', release)
  if (entry.leases === 1) {
    for (const dismiss of [...entry.listeners]) {
      try { dismiss() }
      catch (error) { console.error('[browser-prompts] Could not dismiss suppressed prompt', error) }
    }
  }
  // Each overlay owns its release; a stale replay's close callback cannot
  // unblock a newer overlay. Release only after native detach, not on Continue.
  return release
}
