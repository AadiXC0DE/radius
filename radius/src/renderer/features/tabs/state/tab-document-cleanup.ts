interface DocumentEntry {
  cleanups: Map<string, () => void>
  dispose: () => void
}

const entries = new Map<number, DocumentEntry>()

/** Document-owned resources expire on reload/crash as well as tab closure.
 * Keep this separate from tab lifetime state, which survives navigation. */
export function registerTabDocumentCleanup(tabId: number, key: string, cleanup: () => void): void {
  let entry = entries.get(tabId)
  if (!entry) {
    const handle = window.webContents?.fromId(tabId, { hydrate: false, initialHydration: 'none' })
    if (!handle || handle.isDestroyed) {
      cleanup()
      return
    }
    const release = () => {
      const current = entries.get(tabId)
      if (!current) return
      entries.delete(tabId)
      current.dispose()
      for (const callback of current.cleanups.values()) {
        try { callback() } catch (error) { console.error('[tab-document-cleanup] cleanup failed', error) }
      }
    }
    entry = {
      cleanups: new Map(),
      dispose: () => {
        handle.removeEventListener('destroyed', release)
        handle.removeEventListener('render-process-gone', release)
        handle.removeEventListener('did-navigate', release)
      },
    }
    entries.set(tabId, entry)
    handle.addEventListener('destroyed', release)
    handle.addEventListener('render-process-gone', release)
    // The handle emits did-navigate for main-document commits, separately
    // from did-navigate-in-page; failed/cancelled navigations do not release.
    handle.addEventListener('did-navigate', release)
  }
  entry.cleanups.set(key, cleanup)
}

export function unregisterTabDocumentCleanup(tabId: number, key: string): void {
  const entry = entries.get(tabId)
  if (!entry) return
  entry.cleanups.delete(key)
  if (entry.cleanups.size) return
  entries.delete(tabId)
  entry.dispose()
}
