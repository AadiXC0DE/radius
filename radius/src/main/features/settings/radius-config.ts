import electron from 'electron'
import { join } from 'node:path'
import { radiusBrowserHome } from '@main/lib/persistence/radius-browser-state'
import { openFileInRadiusTab } from '@main/lib/agent-runtime/open-path'
import { RadiusConfigFile } from './radius-config-file'

let current: RadiusConfigFile | undefined
export function getRadiusConfig(): RadiusConfigFile {
  const home = radiusBrowserHome()
  const path = join(home, 'config.toml')
  // Node-based settings tests receive the Electron executable path; the app
  // runtime receives Electron's exports. No native process is needed to edit TOML.
  const app = typeof electron === 'object' ? electron.app : undefined
  const userData = typeof app?.getPath === 'function' ? app.getPath('userData') : join(home, 'state')
  if (current?.path !== path) current = new RadiusConfigFile(path, [
    { path: join(home, 'settings.toml'), kind: 'settings' },
    { path: join(userData, 'settings-preferences.json'), kind: 'preferences' },
    { path: join(userData, 'keybindings.json'), kind: 'keybindings' },
    { path: join(userData, 'browser-shell-profiles.json'), kind: 'profiles' },
  ])
  return current
}

/** Use the authoritative config path and the normal in-app file-tab route. */
export async function openRadiusConfigInTab(openUrl: (url: string) => Promise<void> | void): Promise<void> {
  const config = getRadiusConfig()
  config.read()
  await openFileInRadiusTab(config.path, openUrl)
}
