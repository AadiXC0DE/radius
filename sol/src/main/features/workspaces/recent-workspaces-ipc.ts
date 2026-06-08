import { ipcMain } from 'electron'

import {
  RECENT_WORKSPACES_CLEAR_CHANNEL,
  RECENT_WORKSPACES_LIST_CHANNEL,
  RECENT_WORKSPACES_RECORD_CHANNEL,
  RECENT_WORKSPACES_REMOVE_CHANNEL,
  type BrowserShellRecentWorkspacesResponse,
  type BrowserShellRecordRecentWorkspaceRequest,
  type BrowserShellRemoveRecentWorkspaceRequest,
} from '@shared/workspaces/recent-workspaces'
import {
  clearRecentWorkspaces,
  listRecentWorkspaces,
  recordRecentWorkspaceOpen,
  removeRecentWorkspace,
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
    (_event, request: BrowserShellRemoveRecentWorkspaceRequest): BrowserShellRecentWorkspacesResponse =>
      removeRecentWorkspace(request),
  )
  ipcMain.handle(
    RECENT_WORKSPACES_CLEAR_CHANNEL,
    (): BrowserShellRecentWorkspacesResponse => clearRecentWorkspaces(),
  )
}
