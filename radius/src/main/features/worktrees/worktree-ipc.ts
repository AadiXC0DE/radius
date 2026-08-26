import { BrowserWindow, ipcMain } from 'electron'
import { encodeWindowId } from '@sandbox-technologies/radius-cli/protocol'
import { randomUUID } from 'node:crypto'
import { readFile, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

import { radiusAutomationEnvironment } from '@main/features/automation/automation-server'
import { radiusCliTerminalEnvironment } from '@main/features/cli/radius-cli-paths'
import { browserShellTerminalService } from '@main/lib/terminal/terminal-service'
import { buildRadiusCoreTerminalPopoutPageUrl } from '@shared/internal-pages/urls'
import type { OpenUrlInTabRequest } from '@shared/tabs/open-url-in-tab'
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

interface WorktreeHandlerOptions {
  openUrlInTab?: (window: BrowserWindow, request: OpenUrlInTabRequest) => void
}

type GitHubLoginTerminalResult =
  | { success: true; markerPath: string; terminalId: string }
  | { success: false; error: string }

type GitHubLoginWaitResult = 'connected' | 'failed' | 'interrupted' | 'timed-out'

const GH_WITHOUT_TOKEN_ENV = [
  'env',
  '-u GH_TOKEN',
  '-u GITHUB_TOKEN',
  '-u GH_ENTERPRISE_TOKEN',
  '-u GITHUB_ENTERPRISE_TOKEN',
].join(' ')

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitForGitHubLogin(
  result: Extract<GitHubLoginTerminalResult, { success: true }>,
): Promise<GitHubLoginWaitResult> {
  const deadline = Date.now() + 15 * 60 * 1_000
  try {
    while (Date.now() < deadline) {
      try {
        return (await readFile(result.markerPath, 'utf8')).trim() === '0'
          ? 'connected'
          : 'failed'
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return 'failed'
      }

      const terminal = browserShellTerminalService.list()
        .find((snapshot) => snapshot.id === result.terminalId)
      if (!terminal || terminal.state === 'exited' || terminal.state === 'failed') return 'interrupted'
      await delay(250)
    }
    return 'timed-out'
  } finally {
    await unlink(result.markerPath).catch(() => undefined)
  }
}

function openGitHubLoginTerminal(
  parent: BrowserWindow | undefined,
  request: BrowserShellCreateWorktreeRequest,
  hostname: string,
  options: WorktreeHandlerOptions,
): GitHubLoginTerminalResult {
  if (!parent || parent.isDestroyed() || !options.openUrlInTab) {
    return { success: false, error: 'Radius could not open the GitHub login terminal.' }
  }

  const id = randomUUID()
  const scopeId = `worktree-github-login-${id}`
  const conversationId = scopeId
  const terminalInstanceId = 'github-login'
  const markerPath = join(tmpdir(), `radius-github-auth-${id}.status`)
  const started = browserShellTerminalService.start({
    scopeId,
    conversationId,
    terminalInstanceId,
    projectPath: request.sourceProjectPath,
    label: 'GitHub Login',
    environment: {
      ...radiusAutomationEnvironment({ windowId: encodeWindowId(parent.id) }),
      ...radiusCliTerminalEnvironment(),
      GH_BROWSER: 'radius tab open',
    },
  })
  if (!started.success) return started

  const command = [
    '__radius_git_auth_status=127',
    'if command -v gh >/dev/null 2>&1; then',
    `  ${GH_WITHOUT_TOKEN_ENV} gh auth login --hostname ${hostname} --git-protocol https --web && ${GH_WITHOUT_TOKEN_ENV} gh auth setup-git --hostname ${hostname}`,
    '  __radius_git_auth_status=$?',
    'else',
    '  printf "\\nGitHub CLI is not installed. Opening installation instructions.\\n"',
    '  radius tab open https://cli.github.com/',
    'fi',
    `printf '%s' "$__radius_git_auth_status" > '${markerPath}'`,
    'if [ "$__radius_git_auth_status" -eq 0 ]; then printf "\\nGitHub is connected. Radius is creating your worktree…\\n"; fi',
    'unset __radius_git_auth_status',
  ].join('\n')
  const written = browserShellTerminalService.write({
    terminalId: started.snapshot.id,
    data: `${command}\r`,
  })
  if (!written.success) return written

  options.openUrlInTab(parent, {
    active: true,
    url: buildRadiusCoreTerminalPopoutPageUrl({
      scopeId,
      conversationId,
      terminalInstanceId,
      projectPath: request.sourceProjectPath,
      projectLabel: basename(request.sourceProjectPath),
    }),
  })
  return { success: true, markerPath, terminalId: started.snapshot.id }
}

async function createWorktreeWithRemoteSyncRecovery(
  parent: BrowserWindow | undefined,
  request: BrowserShellCreateWorktreeRequest,
  options: WorktreeHandlerOptions,
): Promise<BrowserShellCreateWorktreeResponse> {
  let response = await createRadiusWorktree(request)
  let githubLoginFailureDetail: string | undefined
  while (!response.success && response.errorType === 'remote-sync-failed') {
    const recovery = await promptNativeWorktreeRemoteSyncRecovery(parent, response, {
      githubLoginFailureDetail,
    })
    githubLoginFailureDetail = undefined
    if (recovery.action === 'cancel') {
      return { success: false, error: 'Create cancelled.', errorType: 'cancelled' }
    }
    if (recovery.action === 'github-login') {
      const opened = openGitHubLoginTerminal(parent, request, recovery.hostname, options)
      if (!opened.success) {
        return { success: false, error: opened.error, errorType: 'git-command-failed' }
      }
      const loginResult = await waitForGitHubLogin(opened)
      if (loginResult !== 'connected') {
        githubLoginFailureDetail = loginResult === 'timed-out'
          ? 'GitHub connection timed out. Check the GitHub Login tab, then try again.'
          : loginResult === 'interrupted'
            ? 'The GitHub Login terminal closed before the connection finished.'
            : 'GitHub CLI did not finish connecting. Check the GitHub Login tab, then try again.'
        continue
      }
      response = await createRadiusWorktree(request)
      continue
    }
    response = await createRadiusWorktree(request, {
      allowStaleRemote: recovery.action === 'continue',
    })
    if (recovery.action === 'continue') return response
  }
  return response
}

export function registerWorktreeHandlers(options: WorktreeHandlerOptions = {}): void {
  ipcMain.handle(
    WORKTREE_CREATE_CHANNEL,
    // A created worktree already surfaces in the recent-workspaces response via
    // the worktree-metadata merge, and the renderer records the explicit open
    // when it attaches the new tab — so no record/broadcast is needed here.
    async (event, request: BrowserShellCreateWorktreeRequest): Promise<BrowserShellCreateWorktreeResponse> => {
      const remoteSyncDialogEnabled = request.showErrorDialog === true &&
        !request.suppressErrorDialogTypes?.includes('remote-sync-failed')
      const response = remoteSyncDialogEnabled
        ? await createWorktreeWithRemoteSyncRecovery(dialogParentForSender(event.sender), request, options)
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
        ? await createWorktreeWithRemoteSyncRecovery(parent, createRequest, options)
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
