import type { ProjectGitOpenFileExternalApp } from '@shared/project-git/contracts'

export const PROJECT_SETTINGS_GET_CHANNEL = 'browser-shell:project-settings:get'
export const PROJECT_SETTINGS_UPDATE_LOCAL_CHANNEL = 'browser-shell:project-settings:update-local'
export const PROJECT_SETTINGS_RESET_LOCAL_CHANNEL = 'browser-shell:project-settings:reset-local'
export const PROJECT_SETTINGS_OPEN_FILE_CHANNEL = 'browser-shell:project-settings:open-file'
export const PROJECT_SETTINGS_CHANGED_EVENT = 'browser-shell:project-settings:changed'

export const PROJECT_SETTINGS_SCHEMA_URL =
  'https://radiusbrowser.com/schemas/settings.repo.schema.json'

export type ProjectSettingsLayerName = 'shared' | 'local'

export type ProjectEnvironmentVariable = {
  id: string
  name: string
  redacted?: boolean
  secret: boolean
  value: string
}

export type ProjectRunScript = {
  command: string
  hidden?: boolean
  id: string
  name: string
}

export type ProjectSettingsState = {
  environmentVariables: ProjectEnvironmentVariable[]
  filesToCopy: string[]
  git: {
    baseRef: string
    deleteBranchOnArchive: boolean
    pushAutoSetupRemote: boolean
    remote: string
  }
  scripts: {
    archive: string
    runScripts: ProjectRunScript[]
    setup: string
  }
}

export type ProjectSettingsFieldSources = Record<string, ProjectSettingsLayerName | 'default'>

export type ProjectSettingsDiagnostic = {
  layer: ProjectSettingsLayerName
  message: string
}

export type ProjectSettingsLayerSnapshot = {
  exists: boolean
  path: string
  settings: ProjectSettingsState
}

export type ProjectSettingsSnapshot = {
  availableOpenFileApps?: ProjectGitOpenFileExternalApp[]
  diagnostics: ProjectSettingsDiagnostic[]
  effective: ProjectSettingsState
  local: ProjectSettingsLayerSnapshot
  projectPath: string
  revision: string
  shared: ProjectSettingsLayerSnapshot
  sources: ProjectSettingsFieldSources
}

export type BrowserShellProjectSettingsGetRequest = {
  projectPath: string
}

export type BrowserShellProjectSettingsUpdateLocalRequest = {
  expectedRevision?: string | null
  projectPath: string
  settings: ProjectSettingsState
}

export type BrowserShellProjectSettingsResetLocalRequest = {
  expectedRevision?: string | null
  projectPath: string
}

export type BrowserShellProjectSettingsOpenFileRequest = {
  app?: ProjectGitOpenFileExternalApp
  layer: ProjectSettingsLayerName
  projectPath: string
}

export type BrowserShellProjectSettingsResponse =
  | { success: true; snapshot: ProjectSettingsSnapshot }
  | { success: false; error: string; conflict?: boolean }

export type BrowserShellProjectSettingsOpenFileResponse =
  | { success: true; path: string }
  | { success: false; error: string }

export type BrowserShellProjectSettingsChangedEvent = {
  projectPath: string
}

export interface BrowserShellProjectSettingsApi {
  get: (request: BrowserShellProjectSettingsGetRequest) => Promise<BrowserShellProjectSettingsResponse>
  updateLocal: (
    request: BrowserShellProjectSettingsUpdateLocalRequest,
  ) => Promise<BrowserShellProjectSettingsResponse>
  resetLocal: (
    request: BrowserShellProjectSettingsResetLocalRequest,
  ) => Promise<BrowserShellProjectSettingsResponse>
  openFile: (
    request: BrowserShellProjectSettingsOpenFileRequest,
  ) => Promise<BrowserShellProjectSettingsOpenFileResponse>
  onChanged: (callback: (event: BrowserShellProjectSettingsChangedEvent) => void) => () => void
}

export const DEFAULT_PROJECT_SETTINGS: ProjectSettingsState = {
  environmentVariables: [],
  filesToCopy: [],
  git: {
    baseRef: '',
    deleteBranchOnArchive: false,
    pushAutoSetupRemote: true,
    remote: 'origin',
  },
  scripts: {
    archive: '',
    runScripts: [],
    setup: '',
  },
}
