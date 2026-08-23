import { join } from 'node:path'

/** Use the optically inset production artwork so the dev Dock tile matches packaged Radius. */
export function createDevelopmentDockIconPath(appPath: string): string {
  return join(appPath, 'resources/build/icons/radius-prod.png')
}
