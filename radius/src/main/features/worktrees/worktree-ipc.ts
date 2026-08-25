import { BrowserWindow, ipcMain } from 'electron'
import { encodeWindowId } from '@sandbox-technologies/radius-cli/protocol'

import {
  WORKTREE_CREATE_CHANNEL,
  WORKTREE_CREATE_WITH_DIALOG_CHANNEL,
  WORKTREE_DELETE_CHANNEL,
  WORKTREE_DELETE_WITH_CONFIRMATION_CHANNEL,
  WORKTREE_GET_SETUP_CHANNEL,
  WORKTREE_LIST_CHANNEL,
  WORKTREE_RENAME_CHANNEL,
  WORKTREE_RUN_SETUP_CHANNEL,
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
  type BrowserShellWorktreeSetupRequest,
  type BrowserShellWorktreeSetupResponse,
} from '@shared/worktrees/contracts'
import {
  confirmNativeWorktreeDelete,
  dialogParentForSender,
  promptNativeWorktreeCreate,
  promptNativeWorktreeRemoteSyncRecovery,
  showNativeWorktreeCreateError,
  showNativeWorktreeDeleteError,
} from './worktree-delete-dialog'
import {
  createRadiusWorktree,
  deleteRadiusWorktree,
  listRadiusWorktrees,
  renameRadiusWorktree,
} from './worktree-service'
import { browserShellWorktreeSetupService } from './worktree-setup-service'

async function createWorktreeWithRemoteSyncRecovery(
  parent: BrowserWindow | undefined,
  request: BrowserShellCreateWorktreeRequest,
): Promise<BrowserShellCreateWorktreeResponse> {
  let response = await createRadiusWorktree(request)
  while (!response.success && response.errorType === 'remote-sync-failed') {
    const recovery = await promptNativeWorktreeRemoteSyncRecovery(parent, response)
    if (recovery === 'cancel') {
      return { success: false, error: 'Create cancelled.', errorType: 'cancelled' }
    }
    response = await createRadiusWorktree(request, {
      allowStaleRemote: recovery === 'continue',
    })
    if (recovery === 'continue') return response
  }
  return response
}

export function registerWorktreeHandlers(): void {
  ipcMain.handle(
    WORKTREE_CREATE_CHANNEL,
    // A created worktree already surfaces in the recent-workspaces response via
    // the worktree-metadata merge, and the renderer records the explicit open
    // when it attaches the new tab — so no record/broadcast is needed here.
    async (event, request: BrowserShellCreateWorktreeRequest): Promise<BrowserShellCreateWorktreeResponse> => {
      const remoteSyncDialogEnabled = request.showErrorDialog === true &&
        !request.suppressErrorDialogTypes?.includes('remote-sync-failed')
      const response = remoteSyncDialogEnabled
        ? await createWorktreeWithRemoteSyncRecovery(dialogParentForSender(event.sender), request)
        : await createRadiusWorktree(request)
      if (
        !response.success &&
        response.errorType !== 'cancelled' &&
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

      const createRequest: BrowserShellCreateWorktreeRequest = {
        sourceProjectPath: request.sourceProjectPath,
        label,
        ...(request.startingRef !== undefined ? { startingRef: request.startingRef } : {}),
        ...(request.startingState !== undefined ? { startingState: request.startingState } : {}),
        ...(request.origin !== undefined ? { origin: request.origin } : {}),
        ...(request.ownerId !== undefined ? { ownerId: request.ownerId } : {}),
        ...(request.protectedRootPaths !== undefined ? { protectedRootPaths: request.protectedRootPaths } : {}),
      }
      const remoteSyncDialogEnabled = !request.suppressErrorDialogTypes?.includes('remote-sync-failed')
      const response = remoteSyncDialogEnabled
        ? await createWorktreeWithRemoteSyncRecovery(parent, createRequest)
        : await createRadiusWorktree(createRequest)
      if (!response.success && response.errorType !== 'cancelled' &&
        !request.suppressErrorDialogTypes?.includes(response.errorType)) {
        await showNativeWorktreeCreateError(parent, response)
      }
      return response
    },
  )
  ipcMain.handle(
    WORKTREE_LIST_CHANNEL,
    (): BrowserShellListWorktreesResponse => listRadiusWorktrees(),
  )
  ipcMain.handle(
    WORKTREE_GET_SETUP_CHANNEL,
    (_event, request: BrowserShellWorktreeSetupRequest): BrowserShellWorktreeSetupResponse =>
      browserShellWorktreeSetupService.get(request),
  )
  ipcMain.handle(
    WORKTREE_RUN_SETUP_CHANNEL,
    (event, request: BrowserShellWorktreeSetupRequest): BrowserShellWorktreeSetupResponse => {
      const window = BrowserWindow.fromWebContents(event.sender)
      return browserShellWorktreeSetupService.run({
        ...request,
        automationContext: {
          ...request.automationContext,
          ...(request.automationContext?.windowId
            ? {}
            : window ? { windowId: encodeWindowId(window.id) } : {}),
        },
      })
    },
  )
  ipcMain.handle(
    WORKTREE_RENAME_CHANNEL,
    (_event, request: BrowserShellRenameWorktreeRequest): BrowserShellRenameWorktreeResponse =>
      renameRadiusWorktree(request),
  )
  ipcMain.handle(
    WORKTREE_DELETE_CHANNEL,
    async (_event, request: BrowserShellDeleteWorktreeRequest): Promise<BrowserShellDeleteWorktreeResponse> => {
      try {
        await browserShellWorktreeSetupService.stop(request, 'The worktree was deleted before setup finished.')
      } catch (error) {
        return {
          success: false,
          error: error instanceof Error ? error.message : String(error),
          errorType: 'git-command-failed',
        }
      }
      return deleteRadiusWorktree(request)
    },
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

      try {
        await browserShellWorktreeSetupService.stop(request, 'The worktree was deleted before setup finished.')
      } catch (error) {
        const response: BrowserShellDeleteWorktreeResponse = {
          success: false,
          error: error instanceof Error ? error.message : String(error),
          errorType: 'git-command-failed',
        }
        await showNativeWorktreeDeleteError(parent, response)
        return response
      }
      const response = await deleteRadiusWorktree(request)
      if (!response.success) {
        await showNativeWorktreeDeleteError(parent, response)
      }
      return response
    },
  )
}
