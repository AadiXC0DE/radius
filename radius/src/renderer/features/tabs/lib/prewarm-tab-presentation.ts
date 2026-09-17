/**
 * Press-time renderer prewarm for tab returns.
 *
 * A tab return's native bind does two things in one `WasShown()`: it re-embeds
 * the renderer's existing surface (drawn by the root display at its next
 * vsync) and it wakes the renderer, which needs a BeginFrame, a main frame and
 * activation before a fresh frame reaches Viz. Measured on the Electron 44
 * lane, the reveal lands one root frame ahead of the fresh content in ~60% of
 * returns (that is the one stale "Thinking" frame). Calling this at
 * pointerdown, before the shell's own selection work and the sync bind IPC,
 * starts the renderer's frame cycle early so the surface the bind embeds is
 * already current.
 *
 * The fork keeps `document.visibilityState` hidden during the prewarm and
 * releases it on bind or after a short timeout, so calling this on a press that
 * turns into a drag is harmless. No-op on forks without the API.
 */
export function prewarmTabPresentation(tabId: number): boolean {
  if (typeof window === 'undefined') return false
  const namespace = window.webContents
  if (!namespace || typeof namespace.prewarmTab !== 'function') return false
  try {
    return namespace.prewarmTab(tabId) === true
  } catch {
    return false
  }
}
