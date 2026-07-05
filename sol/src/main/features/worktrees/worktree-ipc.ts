import { ipcMain } from 'electron'

import {
  WORKTREE_CREATE_CHANNEL,
  WORKTREE_CREATE_WITH_DIALOG_CHANNEL,
  WORKTREE_DELETE_CHANNEL,
  WORKTREE_DELETE_WITH_CONFIRMATION_CHANNEL,
  WORKTREE_LIST_CHANNEL,
  WORKTREE_RENAME_CHANNEL,
  type BrowserShellCreateWorktreeRequest,
  type BrowserShellCreateWorktreeResponse,
  type BrowserShellCreateWorktreeWithDialogRequest,
  type BrowserShellCreateWorktreeWithDialogResponse,
  type BrowserShellDeleteWorktreeRequest,
  type BrowserShellDeleteWorktreeResponse,
  type BrowserShellDeleteWorktreeWithConfirmationRequest,
  type BrowserShellDeleteWorktreeWithConfirmationResponse,
  type BrowserShellListWorktreesResponse,
  type BrowserShellRenameWorktreeRequest,
  type BrowserShellRenameWorktreeResponse,
} from '@shared/worktrees/contracts'
import {
  confirmNativeWorktreeDelete,
  dialogParentForSender,
  promptNativeWorktreeCreate,
  showNativeWorktreeCreateError,
  showNativeWorktreeDeleteError,
} from './worktree-delete-dialog'
import {
  createSolWorktree,
  deleteSolWorktree,
  listSolWorktrees,
  renameSolWorktree,
  startDeletingSolWorktree,
} from './worktree-service'

export function registerWorktreeHandlers(): void {
  ipcMain.handle(
    WORKTREE_CREATE_CHANNEL,
    // A created worktree already surfaces in the recent-workspaces response via
    // the worktree-metadata merge, and the renderer records the explicit open
    // when it attaches the new tab — so no record/broadcast is needed here.
    async (event, request: BrowserShellCreateWorktreeRequest): Promise<BrowserShellCreateWorktreeResponse> => {
      const response = await createSolWorktree(request)
      if (
        !response.success &&
        request.showErrorDialog === true &&
        !request.suppressErrorDialogTypes?.includes(response.errorType)
      ) {
        await showNativeWorktreeCreateError(dialogParentForSender(event.sender), response)
      }
      return response
    },
  )
  ipcMain.handle(
    WORKTREE_CREATE_WITH_DIALOG_CHANNEL,
    async (
      event,
      request: BrowserShellCreateWorktreeWithDialogRequest,
    ): Promise<BrowserShellCreateWorktreeWithDialogResponse> => {
      const parent = dialogParentForSender(event.sender)
      const label = await promptNativeWorktreeCreate(parent, request)
      if (!label) {
        return { success: false, error: 'Create cancelled.', errorType: 'cancelled' }
      }

      const response = await createSolWorktree({
        sourceProjectPath: request.sourceProjectPath,
        label,
        ...(request.startingRef !== undefined ? { startingRef: request.startingRef } : {}),
        ...(request.startingState !== undefined ? { startingState: request.startingState } : {}),
        ...(request.origin !== undefined ? { origin: request.origin } : {}),
        ...(request.ownerId !== undefined ? { ownerId: request.ownerId } : {}),
        ...(request.protectedRootPaths !== undefined ? { protectedRootPaths: request.protectedRootPaths } : {}),
      })
      if (!response.success) {
        await showNativeWorktreeCreateError(parent, response)
      }
      return response
    },
  )
  ipcMain.handle(
    WORKTREE_LIST_CHANNEL,
    (): BrowserShellListWorktreesResponse => listSolWorktrees(),
  )
  ipcMain.handle(
    WORKTREE_RENAME_CHANNEL,
    (_event, request: BrowserShellRenameWorktreeRequest): BrowserShellRenameWorktreeResponse =>
      renameSolWorktree(request),
  )
  ipcMain.handle(
    WORKTREE_DELETE_CHANNEL,
    (_event, request: BrowserShellDeleteWorktreeRequest): Promise<BrowserShellDeleteWorktreeResponse> =>
      deleteSolWorktree(request),
  )
  ipcMain.handle(
    WORKTREE_DELETE_WITH_CONFIRMATION_CHANNEL,
    async (
      event,
      request: BrowserShellDeleteWorktreeWithConfirmationRequest,
    ): Promise<BrowserShellDeleteWorktreeWithConfirmationResponse> => {
      const parent = dialogParentForSender(event.sender)
      if (!await confirmNativeWorktreeDelete(parent, request)) {
        return { success: false, error: 'Delete cancelled.', errorType: 'cancelled' }
      }

      const deletion = startDeletingSolWorktree(request)
      if (!deletion.response.success) {
        await showNativeWorktreeDeleteError(parent, deletion.response)
      }
      if (deletion.response.success && deletion.completion) {
        void deletion.completion.then(async (response) => {
          if (!response.success) {
            const liveParent = parent && !parent.isDestroyed() ? parent : undefined
            await showNativeWorktreeDeleteError(liveParent, response)
          }
        }).catch(async (error: unknown) => {
          const liveParent = parent && !parent.isDestroyed() ? parent : undefined
          await showNativeWorktreeDeleteError(liveParent, {
            success: false,
            error: error instanceof Error ? error.message : String(error),
            errorType: 'git-command-failed',
          })
        })
      }
      return deletion.response
    },
  )
}
