import { app } from 'electron'
import { join, resolve } from 'node:path'
import { prependExecutableDirectory } from './sol-cli-path-utils.ts'

type ElectronProcess = NodeJS.Process & { resourcesPath?: string }

export function resolveBundledSolCliDirectory(): string {
  if (app.isPackaged) {
    const resourcesPath = (process as ElectronProcess).resourcesPath
    if (!resourcesPath) throw new Error('Electron resourcesPath is unavailable.')
    return join(resourcesPath, 'cli')
  }
  return resolve(app.getAppPath(), '..', 'packages', 'sol-cli', 'dist')
}

export function resolveBundledSolCliLauncherPath(): string {
  return join(resolveBundledSolCliDirectory(), 'sol')
}

export function solCliTerminalEnvironment(): Record<string, string> {
  return {
    PATH: prependExecutableDirectory(resolveBundledSolCliDirectory(), process.env.PATH ?? ''),
    SOL_CLI_DISTRIBUTION: 'app',
  }
}
