import { app, BrowserWindow } from 'electron'

/**
 * Whether Radius is the frontmost app. `app.isActive()` exists only on macOS;
 * elsewhere a focused Radius window is the closest equivalent.
 */
export function isAppActive(): boolean {
  const isActive = (app as { isActive?: () => boolean }).isActive
  if (typeof isActive === 'function') return isActive.call(app)
  return BrowserWindow.getFocusedWindow() !== null
}
