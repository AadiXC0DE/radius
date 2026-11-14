import type { BrowserWindow } from 'electron'

/** Focus history is independent of registration/prewarm order and survives blur/hide. */
export class ExternalLinkWindowHistory {
  private readonly focusedWindows = new Map<number, BrowserWindow>()

  observe(window: BrowserWindow): void {
    const focused = () => {
      if (window.isDestroyed()) return
      this.focusedWindows.delete(window.id)
      this.focusedWindows.set(window.id, window)
    }
    window.on('focus', focused)
    window.once('closed', () => {
      this.focusedWindows.delete(window.id)
      window.removeListener('focus', focused)
    })
    if (window.isFocused()) focused()
  }

  mostRecentFirst(): BrowserWindow[] {
    for (const [id, window] of this.focusedWindows) {
      if (window.isDestroyed()) this.focusedWindows.delete(id)
    }
    return Array.from(this.focusedWindows.values()).reverse()
  }
}
