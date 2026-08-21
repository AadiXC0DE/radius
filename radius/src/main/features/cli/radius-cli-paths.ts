import { app } from 'electron'
import { join, resolve } from 'node:path'
import { prependExecutableDirectory } from './radius-cli-path-utils.ts'

type ElectronProcess = NodeJS.Process & { resourcesPath?: string }

export function resolveBundledRadiusCliDirectory(): string {
  if (app.isPackaged) {
    const resourcesPath = (process as ElectronProcess).resourcesPath
    if (!resourcesPath) throw new Error('Electron resourcesPath is unavailable.')
    return join(resourcesPath, 'cli')
  }
  return resolve(app.getAppPath(), '..', 'packages', 'radius-cli', 'dist')
}

export function resolveBundledRadiusCliLauncherPath(): string {
  return join(resolveBundledRadiusCliDirectory(), 'radius')
}

export function resolveBundledRadiusCliMetadataPath(): string {
  return app.isPackaged
    ? join(resolveBundledRadiusCliDirectory(), 'metadata.json')
    : resolve(resolveBundledRadiusCliDirectory(), '..', 'package.json')
}

export function radiusCliEnvironment(basePath = process.env.PATH ?? ''): Record<string, string> {
  return {
    PATH: prependExecutableDirectory(resolveBundledRadiusCliDirectory(), basePath),
    RADIUS_CLI_DISTRIBUTION: 'app',
  }
}

export function radiusCliTerminalEnvironment(): Record<string, string> {
  return radiusCliEnvironment()
}
