import { ipcMain } from 'electron'

import {
  RECENT_WORKSPACES_CLEAR_CHANNEL,
  RECENT_WORKSPACES_DELETE_ARCHIVED_CHANNEL,
  RECENT_WORKSPACES_FORGET_CHANNEL,
  RECENT_WORKSPACES_LIST_CHANNEL,
  RECENT_WORKSPACES_RECORD_CHANNEL,
  RECENT_WORKSPACES_REMOVE_CHANNEL,
  RECENT_WORKSPACES_RESTORE_CHANNEL,
  type BrowserShellDeleteArchivedWorkspaceRequest,
  type BrowserShellForgetRecentWorkspaceRequest,
  type BrowserShellRecentWorkspacesResponse,
  type BrowserShellRecordRecentWorkspaceRequest,
  type BrowserShellRemoveRecentWorkspaceRequest,
  type BrowserShellRestoreArchivedWorkspaceRequest,
} from '@shared/workspaces/recent-workspaces'
import {
  clearRecentWorkspaces,
  deleteArchivedWorkspace,
  forgetRecentWorkspace,
  listRecentWorkspaces,
  recordRecentWorkspaceOpen,
  removeRecentWorkspace,
  restoreArchivedWorkspace,
} from './recent-workspaces-service'

export function registerRecentWorkspaceHandlers(): void {
  ipcMain.handle(
    RECENT_WORKSPACES_LIST_CHANNEL,
    (): BrowserShellRecentWorkspacesResponse => listRecentWorkspaces(),
  )
  ipcMain.handle(
    RECENT_WORKSPACES_RECORD_CHANNEL,
    (_event, request: BrowserShellRecordRecentWorkspaceRequest): BrowserShellRecentWorkspacesResponse =>
      recordRecentWorkspaceOpen(request),
  )
  ipcMain.handle(
    RECENT_WORKSPACES_REMOVE_CHANNEL,
    (_event, request: BrowserShellRemoveRecentWorkspaceRequest): Promise<BrowserShellRecentWorkspacesResponse> =>
      removeRecentWorkspace(request),
  )
  ipcMain.handle(
    RECENT_WORKSPACES_RESTORE_CHANNEL,
    (_event, request: BrowserShellRestoreArchivedWorkspaceRequest): Promise<BrowserShellRecentWorkspacesResponse> =>
      restoreArchivedWorkspace(request),
  )
  ipcMain.handle(
    RECENT_WORKSPACES_DELETE_ARCHIVED_CHANNEL,
    (_event, request: BrowserShellDeleteArchivedWorkspaceRequest): Promise<BrowserShellRecentWorkspacesResponse> =>
      deleteArchivedWorkspace(request),
  )
  ipcMain.handle(
    RECENT_WORKSPACES_FORGET_CHANNEL,
    (_event, request: BrowserShellForgetRecentWorkspaceRequest): BrowserShellRecentWorkspacesResponse =>
      forgetRecentWorkspace(request),
  )
  ipcMain.handle(
    RECENT_WORKSPACES_CLEAR_CHANNEL,
    (): BrowserShellRecentWorkspacesResponse => clearRecentWorkspaces(),
  )
}
