import type { BrowserShellBrowserSurface } from '@shared/browser-surfaces/contracts'

export const FILE_DIALOG_SHOW_CHANNEL = 'browser-shell:files:show-dialog'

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
