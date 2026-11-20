import { BrowserWindow, type Rectangle } from 'electron'
import { randomUUID } from 'node:crypto'
import { buildBrowserWindowOptions, keepTrafficLightsVisibleInFullscreen } from './browser-window-options'
import { initialWindowBoundsOverride } from './agent-window-mode'
import { getNativeSettingsPreferences } from '../features/settings/settings-preferences-store'
import { activeProfileSpaceWindow } from '../features/profiles/window-manager/profile-space-presentation'
import { WINDOW_CONTROLS_FULLSCREEN_STATE_CHANGED_CHANNEL } from '@shared/window-controls/contracts'

/** Native presentation lifetime only. Never register this window with a
 * Profile, load shell code, restore tabs, or persist its ephemeral session.
 * The pinned fork currently requires a BrowserWindow presentation host; its
 * empty WebContents is deliberately not a profile runtime. */
export function createPresentationWindow(bounds?: Rectangle): BrowserWindow {
  const options = buildBrowserWindowOptions(initialWindowBoundsOverride() ?? bounds,
    '', '', false, getNativeSettingsPreferences().tabLayout)
  delete options.browserTabSessionOptions
  delete options.browserTabSessionWindow
  options.title = 'Radius'
  options.webPreferences = {
    partition: `radius-presentation-${randomUUID()}`,
    sandbox: true, contextIsolation: true, nodeIntegration: false,
  }
  const host = new BrowserWindow(options)
  host.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  host.webContents.on('will-navigate', event => event.preventDefault())
  keepTrafficLightsVisibleInFullscreen(host, fullscreen => {
    const runtime = activeProfileSpaceWindow(host)
    if (runtime === host || runtime.isDestroyed() || runtime.webContents.isDestroyed()) return
    runtime.webContents.send(WINDOW_CONTROLS_FULLSCREEN_STATE_CHANGED_CHANNEL, fullscreen)
  })
  return host
}
