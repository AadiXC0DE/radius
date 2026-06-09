import type { BrowserShellWorkspaceKind } from '@shared/worktrees/contracts'

export const RECENT_WORKSPACES_LIST_CHANNEL = 'browser-shell:recent-workspaces:list'
export const RECENT_WORKSPACES_RECORD_CHANNEL = 'browser-shell:recent-workspaces:record'
export const RECENT_WORKSPACES_REMOVE_CHANNEL = 'browser-shell:recent-workspaces:remove'
export const RECENT_WORKSPACES_CLEAR_CHANNEL = 'browser-shell:recent-workspaces:clear'
export const RECENT_WORKSPACES_CHANGED_EVENT = 'browser-shell:recent-workspaces:changed'

export interface BrowserShellRecentWorkspaceRecord {
  path: string
  name: string
  lastOpened: number
  kind?: BrowserShellWorkspaceKind
  workspaceId?: string
  sourceProjectPath?: string
}

export interface BrowserShellRecordRecentWorkspaceRequest {
  path: string
  name: string
  lastOpened?: number
  kind?: BrowserShellWorkspaceKind
  workspaceId?: string
  sourceProjectPath?: string
}

export interface BrowserShellRemoveRecentWorkspaceRequest {
  path: string
}

export type BrowserShellRecentWorkspacesResponse = {
  success: true
  recentWorkspaces: BrowserShellRecentWorkspaceRecord[]
}
