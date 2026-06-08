import { ipcMain } from 'electron'

import {
  WORKTREE_CREATE_CHANNEL,
  WORKTREE_DELETE_CHANNEL,
  WORKTREE_LIST_CHANNEL,
  type BrowserShellCreateWorktreeRequest,
  type BrowserShellCreateWorktreeResponse,
  type BrowserShellDeleteWorktreeRequest,
  type BrowserShellDeleteWorktreeResponse,
  type BrowserShellListWorktreesResponse,
} from '@shared/worktrees/contracts'
import { createSolWorktree, deleteSolWorktree, listSolWorktrees } from './worktree-service'

export function registerWorktreeHandlers(): void {
  ipcMain.handle(
    WORKTREE_CREATE_CHANNEL,
    // A created worktree already surfaces in the recent-workspaces response via
    // the worktree-metadata merge, and the renderer records the explicit open
    // when it attaches the new tab — so no record/broadcast is needed here.
    (_event, request: BrowserShellCreateWorktreeRequest): Promise<BrowserShellCreateWorktreeResponse> =>
      createSolWorktree(request),
  )
  ipcMain.handle(
    WORKTREE_LIST_CHANNEL,
    (): BrowserShellListWorktreesResponse => listSolWorktrees(),
  )
  ipcMain.handle(
    WORKTREE_DELETE_CHANNEL,
    (_event, request: BrowserShellDeleteWorktreeRequest): Promise<BrowserShellDeleteWorktreeResponse> =>
      deleteSolWorktree(request),
  )
}
