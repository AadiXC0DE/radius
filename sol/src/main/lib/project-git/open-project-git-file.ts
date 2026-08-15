import { execFileSync } from 'node:child_process'
import { statSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import process from 'node:process'

import {
  PROJECT_GIT_OPEN_FILE_APP_OPTIONS,
  type ProjectGitOpenFileExternalApp,
  type ProjectGitOpenFileResponse,
} from '@shared/project-git/contracts'

const EXTERNAL_APP_CONFIG: Record<ProjectGitOpenFileExternalApp, { label: string, macAppName: string }> = {
  finder: { label: 'Finder', macAppName: 'Finder' },
  cursor: { label: 'Cursor', macAppName: 'Cursor' },
  vscode: { label: 'VS Code', macAppName: 'Visual Studio Code' },
  'vscode-insiders': { label: 'VS Code Insiders', macAppName: 'Visual Studio Code - Insiders' },
  zed: { label: 'Zed', macAppName: 'Zed' },
  windsurf: { label: 'Windsurf', macAppName: 'Windsurf' },
  sublime: { label: 'Sublime Text', macAppName: 'Sublime Text' },
  xcode: { label: 'Xcode', macAppName: 'Xcode' },
  warp: { label: 'Warp', macAppName: 'Warp' },
  terminal: { label: 'Terminal', macAppName: 'Terminal' },
  iterm: { label: 'iTerm', macAppName: 'iTerm' },
  ghostty: { label: 'Ghostty', macAppName: 'Ghostty' },
  intellij: { label: 'IntelliJ IDEA', macAppName: 'IntelliJ IDEA' },
  webstorm: { label: 'WebStorm', macAppName: 'WebStorm' },
  pycharm: { label: 'PyCharm', macAppName: 'PyCharm' },
  phpstorm: { label: 'PhpStorm', macAppName: 'PhpStorm' },
  rubymine: { label: 'RubyMine', macAppName: 'RubyMine' },
  goland: { label: 'GoLand', macAppName: 'GoLand' },
  clion: { label: 'CLion', macAppName: 'CLion' },
  rider: { label: 'Rider', macAppName: 'Rider' },
  datagrip: { label: 'DataGrip', macAppName: 'DataGrip' },
  appcode: { label: 'AppCode', macAppName: 'AppCode' },
  fleet: { label: 'Fleet', macAppName: 'Fleet' },
  rustrover: { label: 'RustRover', macAppName: 'RustRover' },
  system: { label: 'Default Editor', macAppName: '' },
}

const MAC_WORKSPACE_FILE_APPS = new Set<ProjectGitOpenFileExternalApp>([
  'cursor',
  'vscode',
  'vscode-insiders',
  'zed',
  'windsurf',
  'sublime',
  'xcode',
  'intellij',
  'webstorm',
  'pycharm',
  'phpstorm',
  'rubymine',
  'goland',
  'clion',
  'rider',
  'datagrip',
  'appcode',
  'fleet',
  'rustrover',
])

export interface OpenProjectGitFileOptions {
  platform?: NodeJS.Platform
  execFileSync?: (file: string, args: string[], options: { stdio: 'ignore' }) => unknown
  openPath: (targetPath: string) => Promise<string>
}

export interface ListAvailableProjectGitOpenFileAppsOptions {
  platform?: NodeJS.Platform
  execFileSync?: (file: string, args: string[], options: { stdio: 'ignore' }) => unknown
}

let cachedAvailableApps: ProjectGitOpenFileExternalApp[] | undefined

export function listAvailableProjectGitOpenFileAppsWithDependencies(
  options: ListAvailableProjectGitOpenFileAppsOptions = {},
): ProjectGitOpenFileExternalApp[] {
  const platform = options.platform ?? process.platform
  if (platform !== 'darwin') return ['system']

  const resolveApplication = options.execFileSync ?? execFileSync
  return PROJECT_GIT_OPEN_FILE_APP_OPTIONS.flatMap(({ id }) => {
    if (id === 'system') return [id]
    try {
      resolveApplication('open', ['-Ra', EXTERNAL_APP_CONFIG[id].macAppName], { stdio: 'ignore' })
      return [id]
    } catch {
      return []
    }
  })
}

export function listAvailableProjectGitOpenFileApps(): ProjectGitOpenFileExternalApp[] {
  cachedAvailableApps ??= listAvailableProjectGitOpenFileAppsWithDependencies()
  return [...cachedAvailableApps]
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function normalizeProjectPath(projectPath: string): string {
  return projectPath.trim()
}

function normalizeExternalApp(app: ProjectGitOpenFileExternalApp | undefined): ProjectGitOpenFileExternalApp {
  return app && app in EXTERNAL_APP_CONFIG ? app : 'system'
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  try {
    return JSON.stringify(error)
  } catch {
    return String(error)
  }
}

function macPreferredAppOpenArgs(
  app: ProjectGitOpenFileExternalApp,
  projectPath: string,
  targetPath: string,
): string[] {
  const config = EXTERNAL_APP_CONFIG[app]
  return [
    '-a',
    config.macAppName,
    ...(MAC_WORKSPACE_FILE_APPS.has(app) ? [projectPath, targetPath] : [targetPath]),
  ]
}

export async function openProjectGitFileWithDependencies(
  rawProjectPath: string,
  rawFilePath: string,
  requestedApp: ProjectGitOpenFileExternalApp | undefined,
  options: OpenProjectGitFileOptions,
): Promise<ProjectGitOpenFileResponse> {
  const projectPath = normalizeProjectPath(rawProjectPath)
  const filePath = rawFilePath.trim()
  const app = normalizeExternalApp(requestedApp)
  const platform = options.platform ?? process.platform
  const runOpen = options.execFileSync ?? execFileSync
  const openPath = options.openPath

  if (!projectPath || !isDirectory(projectPath)) {
    return { success: false, projectPath, filePath, app, error: 'Project folder was not found.' }
  }

  if (!filePath) {
    return { success: false, projectPath, filePath, app, error: 'File path is required.' }
  }

  const targetPath = isAbsolute(filePath) ? filePath : resolve(projectPath, filePath)

  try {
    if (platform === 'darwin' && app === 'finder') {
      runOpen('open', ['-R', targetPath], { stdio: 'ignore' })
      return { success: true, projectPath, filePath, app }
    }

    if (platform === 'darwin' && app !== 'system') {
      const config = EXTERNAL_APP_CONFIG[app]
      try {
        runOpen('open', macPreferredAppOpenArgs(app, projectPath, targetPath), { stdio: 'ignore' })
        return { success: true, projectPath, filePath, app }
      } catch (preferredAppError) {
        const fallbackError = await openPath(targetPath)
        if (!fallbackError) return { success: true, projectPath, filePath, app }
        return {
          success: false,
          projectPath,
          filePath,
          app,
          error: [
            `Unable to open in ${config.label}: ${getErrorMessage(preferredAppError)}`,
            `System fallback failed: ${fallbackError}`,
          ].join('\n'),
        }
      }
    }

    const error = await openPath(targetPath)
    if (error) {
      return { success: false, projectPath, filePath, app, error }
    }

    return { success: true, projectPath, filePath, app }
  } catch (error) {
    return {
      success: false,
      projectPath,
      filePath,
      app,
      error: getErrorMessage(error),
    }
  }
}
