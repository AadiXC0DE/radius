import { BrowserWindow } from 'electron'

// Tracks which BrowserWindow ids belong to the browser-shell (vs. settings,
// dev tools, etc.). Set once during startup by the main entry point and read
// by any module that needs to dispatch into the shell — currently the tab
// switcher and the browser-shortcut dispatcher.
let isBrowserShellWindowImpl: (windowId: number) => boolean = () => false

export function setIsBrowserShellWindow(predicate: (windowId: number) => boolean): void {
  isBrowserShellWindowImpl = predicate
}

export function isBrowserShellWindow(windowId: number): boolean {
  return isBrowserShellWindowImpl(windowId)
}

// Pick the most reasonable browser-shell BrowserWindow to dispatch into.
// Prefers the focused window (matches what the user just interacted with);
// otherwise returns the first visible browser-shell window. Returns null if
// no browser-shell window is present (e.g. only a settings window is open).
export function findHostBrowserShellWindow(): BrowserWindow | null {
  const focused = BrowserWindow.getFocusedWindow()
  if (focused && !focused.isDestroyed() && isBrowserShellWindowImpl(focused.id)) {
    return focused
  }
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed() && window.isVisible() && isBrowserShellWindowImpl(window.id)) {
      return window
    }
  }
  return null
}
