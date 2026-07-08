import type { BrowserShellBrowserSurface } from '@shared/browser-surfaces/contracts'

export const FILE_DIALOG_SHOW_CHANNEL = 'browser-shell:files:show-dialog'
export const BROWSER_SHELL_READ_TEXT_FILE_CHANNEL = 'browser-shell:files:read-text'
export const BROWSER_SHELL_LIST_WORKSPACE_FILES_CHANNEL = 'browser-shell:files:list-workspace-files'
export const BROWSER_SHELL_READ_TEXT_FILE_MAX_BYTES = 1024 * 1024
export const BROWSER_SHELL_LIST_WORKSPACE_FILES_MAX_FILES = 10_000

export type BrowserShellFileDialogKind =
  | 'directory'
  | 'fsa-write-permission'
  | 'open'
  | 'save'

export interface BrowserShellFileDialogRequest {
  kind: BrowserShellFileDialogKind
  origin: string
  browserSurface?: BrowserShellBrowserSurface
  accept?: string[]
  defaultFileName?: string
  handlePath?: string
  mode?: string
  multiple?: boolean
  startIn?: string
  suggestedName?: string
  title?: string
  types?: unknown[]
}

export type BrowserShellFileDialogResponse =
  | { action: 'cancel' }
  | { action: 'decision'; decision: 'grant' | 'deny' }
  | { action: 'select-path'; path: string }
  | { action: 'select-paths'; paths: string[] }

export interface BrowserShellReadTextFileRequest {
  path: string
  maxBytes?: number
}

export interface BrowserShellListWorkspaceFilesRequest {
  rootPath: string
  selectedPath?: string | null
  maxFiles?: number
}

export interface BrowserShellWorkspaceFileEntry {
  path: string
  absolutePath: string
}

export type BrowserShellReadTextFileResponse =
  | {
    success: true
    path: string
    content: string
    sizeBytes: number
    readBytes: number
    truncated: boolean
    mtimeMs: number | null
  }
  | {
    success: false
    path: string
    error: string
    notFound?: boolean
    isDirectory?: boolean
    binary?: boolean
  }

export type BrowserShellListWorkspaceFilesResponse =
  | {
    success: true
    rootPath: string
    files: BrowserShellWorkspaceFileEntry[]
    truncated: boolean
    source: 'git' | 'scan'
  }
  | {
    success: false
    rootPath: string
    files: BrowserShellWorkspaceFileEntry[]
    error: string
    notFound?: boolean
    isDirectory?: boolean
  }
