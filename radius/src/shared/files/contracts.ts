import type { BrowserShellBrowserSurface } from '@shared/browser-surfaces/contracts'

export const FILE_DIALOG_SHOW_CHANNEL = 'browser-shell:files:show-dialog'
export const BROWSER_SHELL_READ_TEXT_FILE_CHANNEL = 'browser-shell:files:read-text'
export const BROWSER_SHELL_WRITE_TEXT_FILE_CHANNEL = 'browser-shell:files:write-text'
export const FILE_VIEWER_DISCARD_CONFIRMATION_MESSAGE = 'Discard unsaved changes to this file?'
export const BROWSER_SHELL_LIST_WORKSPACE_FILES_CHANNEL = 'browser-shell:files:list-workspace-files'
export const BROWSER_SHELL_READ_TEXT_FILE_MAX_BYTES = 1024 * 1024
export const BROWSER_SHELL_FILE_PREVIEW_MAX_BYTES = 64 * 1024 * 1024
export const BROWSER_SHELL_VIDEO_PREVIEW_MAX_BYTES = 8 * 1024 * 1024 * 1024
export const BROWSER_SHELL_LIST_WORKSPACE_FILES_MAX_FILES = 10_000

export type BrowserShellFilePreviewMediaKind = 'image' | 'pdf' | 'video'

export interface BrowserShellFilePreviewMedia {
  kind: BrowserShellFilePreviewMediaKind
  mimeType: string
}

const BROWSER_SHELL_FILE_PREVIEW_MEDIA_BY_EXTENSION: Readonly<Record<string, BrowserShellFilePreviewMedia>> = {
  '.avif': { kind: 'image', mimeType: 'image/avif' },
  '.bmp': { kind: 'image', mimeType: 'image/bmp' },
  '.gif': { kind: 'image', mimeType: 'image/gif' },
  '.ico': { kind: 'image', mimeType: 'image/x-icon' },
  '.jpeg': { kind: 'image', mimeType: 'image/jpeg' },
  '.jpg': { kind: 'image', mimeType: 'image/jpeg' },
  '.png': { kind: 'image', mimeType: 'image/png' },
  '.pdf': { kind: 'pdf', mimeType: 'application/pdf' },
  '.svg': { kind: 'image', mimeType: 'image/svg+xml' },
  '.webp': { kind: 'image', mimeType: 'image/webp' },
  '.m4v': { kind: 'video', mimeType: 'video/mp4' },
  '.mkv': { kind: 'video', mimeType: 'video/x-matroska' },
  '.mov': { kind: 'video', mimeType: 'video/quicktime' },
  '.mp4': { kind: 'video', mimeType: 'video/mp4' },
  '.mpeg': { kind: 'video', mimeType: 'video/mpeg' },
  '.mpg': { kind: 'video', mimeType: 'video/mpeg' },
  '.ogv': { kind: 'video', mimeType: 'video/ogg' },
  '.webm': { kind: 'video', mimeType: 'video/webm' },
}

export function getBrowserShellFilePreviewMedia(
  filePath: string,
): BrowserShellFilePreviewMedia | null {
  const normalizedPath = filePath.trim().toLowerCase()
  const extensionIndex = normalizedPath.lastIndexOf('.')
  if (extensionIndex < 0) return null
  return BROWSER_SHELL_FILE_PREVIEW_MEDIA_BY_EXTENSION[normalizedPath.slice(extensionIndex)] ?? null
}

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

export interface BrowserShellWriteTextFileRequest {
  path: string
  content: string
  expectedRevision: string
}

export type BrowserShellWriteTextFileResponse =
  | { success: true; path: string; revision: string; sizeBytes: number; mtimeMs: number }
  | { success: false; path: string; error: string; conflict?: boolean; recoveryPath?: string }

export interface BrowserShellListWorkspaceFilesRequest {
  rootPath: string
  /** File-picker search ranks the complete bounded index before limiting results. */
  query?: string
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
    previewKind: 'text'
    path: string
    content: string
    sizeBytes: number
    readBytes: number
    truncated: boolean
    mtimeMs: number | null
    revision?: string | null
  }
  | {
    success: true
    previewKind: BrowserShellFilePreviewMediaKind
    path: string
    previewUrl: string
    mimeType: string
    sizeBytes: number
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
