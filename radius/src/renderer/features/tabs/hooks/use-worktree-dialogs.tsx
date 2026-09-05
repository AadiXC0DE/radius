import React from 'react'
import { toast } from 'sonner'
import type { BrowserShellWorktreeDeletionFinishedPayload } from '@shared/worktrees/contracts'
import { encodeGroupId, encodeTabId } from '@sandbox-technologies/radius-cli/protocol'

import type { ProjectRecord } from '@renderer/features/chat/context/chat-conversations-state'
import {
  normalizeProjectRootPath,
  projectIdForRootPath,
  projectLabelForRootPath,
} from '@renderer/features/chat/lib/chat-project-domain'
import type { TabGroup } from '@renderer/features/tabs/groups/tab-groups'
import type { BrowserShellTabExtras } from '@renderer/features/tabs/state/tab-extras-store'
import type {
  BrowserShellCreateWorktreeResponse,
  BrowserShellWorkspaceRecord,
} from '@shared/worktrees/contracts'

type WorktreeCreationFailure = Extract<BrowserShellCreateWorktreeResponse, { success: false }>

function worktreeNameKey(label: string): string {
  return label.trim().replace(/\s+/g, ' ').toLowerCase()
}

// Suggest "<project>_2", incrementing the suffix until the nickname is free.
// Worktree nicknames are globally unique, so we compare against every existing
// worktree label; the main process still enforces this authoritatively.
function defaultWorktreeName(projectLabel: string, takenLabels: ReadonlySet<string>): string {
  const base = projectLabel.trim() || 'worktree'
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${base}_${suffix}`
    if (!takenLabels.has(worktreeNameKey(candidate))) return candidate
  }
}

export type OpenedWorktreeWorkspaceTab = {
  groupId: string | null
  tabId: number
}

export type WorktreeCreationSource = {
  label?: string | null
  rootPath: string
}

export type WorktreeWorkspaceOpenOptions = {
  projectGroupPlacement?: {
    groupIds: readonly string[]
  }
}

type CreateWorktreeOptions = {
  retryWorkspace?: { result: OpenedWorktreeWorkspaceTab; workspace: BrowserShellWorkspaceRecord }
  promptForName?: boolean
  onWorkspaceOpened?: (
    result: OpenedWorktreeWorkspaceTab,
    workspace: BrowserShellWorkspaceRecord,
  ) => void
} & WorktreeWorkspaceOpenOptions

type UseWorktreeDialogsOptions = {
  openWorkspaceTab: (
    workspace: BrowserShellWorkspaceRecord,
    options?: WorktreeWorkspaceOpenOptions,
  ) => Promise<OpenedWorktreeWorkspaceTab | null>
  onWorktreeCreationFailed: (
    result: OpenedWorktreeWorkspaceTab,
    workspace: BrowserShellWorkspaceRecord,
    failure: WorktreeCreationFailure,
  ) => void
  onWorktreeReady: (
    result: OpenedWorktreeWorkspaceTab,
    workspace: BrowserShellWorkspaceRecord,
  ) => void
  onWorktreePreparing: (result: OpenedWorktreeWorkspaceTab, workspace: BrowserShellWorkspaceRecord | null) => void
  onWorktreeDeleted: (groupId: string, rootPath: string) => void
  projectsById: Record<string, ProjectRecord>
  tabExtrasById: Record<number, BrowserShellTabExtras | undefined>
}

type UseWorktreeDialogsResult = {
  createWorktreeFromProjectGroup: (group: TabGroup) => void
  createWorktreeFromProjectSource: (
    source: WorktreeCreationSource,
    options?: CreateWorktreeOptions,
  ) => void
  deleteWorktreeFromProjectGroup: (group: TabGroup) => void
  /** Reserved for renderer-owned dialogs that still need provider-root placement. */
  worktreeDialogs: React.ReactNode
}

/**
 * Owns the "Create Worktree" and "Delete Worktree" flows for project groups:
 * the worktree IPC calls, naming defaults, and delete confirmation response
 * handling. Workspace opening is injected by the tabs provider; deletion and
 * native tab shutdown are coordinated by main independently of this hook.
 */
export function useWorktreeDialogs({
  openWorkspaceTab,
  onWorktreeCreationFailed,
  onWorktreeReady,
  onWorktreePreparing,
  onWorktreeDeleted,
  projectsById,
  tabExtrasById,
}: UseWorktreeDialogsOptions): UseWorktreeDialogsResult {
  const worktreeDialogPendingRef = React.useRef(false)
  const retryingTabIdsRef = React.useRef(new Set<number>())
  const projectsRef = React.useRef(projectsById)
  React.useLayoutEffect(() => {
    projectsRef.current = projectsById
  }, [projectsById])

  React.useEffect(() => {
    const pending = new Set<string>()
    const toastId = (workspaceId: string) => `worktree-deletion:${workspaceId}`
    const showResult = (payload: BrowserShellWorktreeDeletionFinishedPayload) => {
      const id = toastId(payload.workspaceId)
      if (payload.response.success) {
        toast.success('Worktree deleted', { id, duration: 2_000 })
      } else {
        toast.error('Worktree cleanup needs attention', {
          id,
          description: payload.response.error,
          duration: Infinity,
          action: {
            label: 'Retry',
            onClick: () => {
              toast.loading('Deleting worktree…', { id })
              void window.browserShell.worktrees.delete({
                workspaceId: payload.workspaceId,
                rootPath: payload.rootPath,
              }).then((response) => showResult({ ...payload, response }), (error: unknown) => {
                toast.error('Worktree cleanup needs attention', {
                  id, description: error instanceof Error ? error.message : String(error),
                })
              })
            },
          },
        })
      }
    }
    const unsubscribeAccepted = window.browserShell.worktrees.onDeletionAccepted((payload) => {
      if (!Object.values(projectsRef.current).some((project) =>
        project.workspaceId === payload.workspaceId ||
        normalizeProjectRootPath(project.rootPath) === normalizeProjectRootPath(payload.rootPath))) return
      pending.add(payload.workspaceId)
      toast.loading('Deleting worktree…', {
        id: toastId(payload.workspaceId),
        description: 'Closing tabs and stopping workspace activity.',
      })
    })
    const unsubscribeFinished = window.browserShell.worktrees.onDeletionFinished((payload) => {
      if (!pending.delete(payload.workspaceId)) return
      showResult(payload)
    })
    return () => {
      unsubscribeAccepted()
      unsubscribeFinished()
      for (const workspaceId of pending) toast.dismiss(toastId(workspaceId))
    }
  }, [])

  const createWorktreeFromProjectSource = React.useCallback((
    source: WorktreeCreationSource,
    options?: CreateWorktreeOptions,
  ) => {
    const sourceProjectPath = normalizeProjectRootPath(source.rootPath)
    if (!sourceProjectPath) return
    const retryWorkspace = options?.retryWorkspace
    if (retryWorkspace && retryingTabIdsRef.current.has(retryWorkspace.result.tabId)) return
    const promptForName = options?.promptForName !== false
    // Only serialize flows that own a native modal. Automatic creation from
    // the section plus button or keyboard shortcut has no dialog and each
    // request owns its own lifecycle, so it must remain concurrent.
    if (promptForName && worktreeDialogPendingRef.current) return
    if (retryWorkspace) retryingTabIdsRef.current.add(retryWorkspace.result.tabId)
    if (promptForName) worktreeDialogPendingRef.current = true

    const baseLabel = source.label?.trim() || projectLabelForRootPath(sourceProjectPath)
    void (async () => {
      const requestId = crypto.randomUUID()
      let preparedWorkspace: BrowserShellWorkspaceRecord | null = retryWorkspace?.workspace ?? null
      let openedWorkspacePromise: Promise<OpenedWorktreeWorkspaceTab | null> | null = retryWorkspace
        ? Promise.resolve(retryWorkspace.result)
        : null
      const openWorkspaceOnce = (workspace: BrowserShellWorkspaceRecord) => {
        preparedWorkspace = workspace
        if (retryWorkspace) onWorktreePreparing(retryWorkspace.result, workspace)
        openedWorkspacePromise ??= openWorkspaceTab(workspace, {
          projectGroupPlacement: options?.projectGroupPlacement,
        })
        return openedWorkspacePromise
      }
      const settlePreparedWorkspaceFailure = async (failure: WorktreeCreationFailure) => {
        if (!openedWorkspacePromise || !preparedWorkspace) return
        const openedWorkspace = await openedWorkspacePromise
        if (openedWorkspace) {
          onWorktreeCreationFailed(openedWorkspace, preparedWorkspace, failure)
        }
      }
      const stopListeningForPreparedWorktree = window.browserShell.worktrees.onCreationPrepared((payload) => {
        if (payload.requestId !== requestId) return
        void openWorkspaceOnce(payload.workspace)
      })
      try {
        if (retryWorkspace) onWorktreePreparing(retryWorkspace.result, null)
        let takenLabels = new Set<string>()
        if (promptForName) {
          try {
            const response = await window.browserShell.worktrees.list()
            if (response.success) {
              takenLabels = new Set(response.worktrees.map((worktree) => worktreeNameKey(worktree.label)))
            }
          } catch {
            // Best-effort: fall back to the base suffix if listing fails. The main
            // process still rejects a duplicate nickname on create.
          }
        }

        const protectedRootPaths = Array.from(new Set([
          sourceProjectPath,
          ...Object.values(tabExtrasById)
            .map((extras) => extras?.projectPath)
            .filter((projectPath): projectPath is string => Boolean(projectPath)),
        ]))

        const response = promptForName
          ? await window.browserShell.worktrees.createWithDialog({
              requestId,
              sourceProjectPath,
              defaultLabel: defaultWorktreeName(baseLabel, takenLabels),
              startingState: 'head',
              protectedRootPaths,
            })
          : await window.browserShell.worktrees.create({
              requestId,
              sourceProjectPath,
              label: baseLabel,
              autoLabel: true,
              startingState: 'head',
              protectedRootPaths,
              showErrorDialog: !retryWorkspace,
              suppressErrorDialogTypes: ['remote-sync-failed'],
            })
        if (!response.success) {
          await settlePreparedWorkspaceFailure(response)
          if (response.errorType !== 'cancelled') {
            console.warn('[worktrees] failed to create worktree:', response.error)
          }
          return
        }

        const result = await openWorkspaceOnce(response.workspace)
        if (result === null) {
          console.warn('[worktrees] worktree was created, but Radius could not open a tab for it.')
          return
        }
        onWorktreeReady(result, response.workspace)
        try {
          const setupResponse = await window.browserShell.worktrees.runSetup({
            workspaceId: response.workspace.id,
            rootPath: response.workspace.rootPath,
            automationContext: {
              ...(result.groupId ? { groupId: encodeGroupId(result.groupId) } : {}),
              tabId: encodeTabId(result.tabId),
            },
          })
          if (!setupResponse.success) {
            console.warn('[worktrees] worktree was created, but setup could not start:', setupResponse.error)
          }
        } catch (error) {
          console.warn('[worktrees] worktree was created, but setup could not start:', error)
        }
        options?.onWorkspaceOpened?.(result, response.workspace)
      } catch (error: unknown) {
        await settlePreparedWorkspaceFailure({
          success: false,
          error: error instanceof Error ? error.message : String(error),
          errorType: 'git-command-failed',
        }).catch((settleError: unknown) => {
          console.warn('[worktrees] failed to settle an incomplete worktree tab:', settleError)
        })
        console.warn('[worktrees] failed to create worktree:', error)
      } finally {
        stopListeningForPreparedWorktree()
        if (retryWorkspace) retryingTabIdsRef.current.delete(retryWorkspace.result.tabId)
        if (promptForName) worktreeDialogPendingRef.current = false
      }
    })()
  }, [onWorktreeCreationFailed, onWorktreeReady, onWorktreePreparing, openWorkspaceTab, tabExtrasById])

  const createWorktreeFromProjectGroup = React.useCallback((group: TabGroup) => {
    const project = group.projectId ? projectsById[group.projectId] : null
    if (!project?.rootPath) return

    const sourceProjectPath = project.kind === 'worktree' && project.sourceProjectPath
      ? project.sourceProjectPath
      : project.rootPath
    const sourceProject = projectsById[projectIdForRootPath(sourceProjectPath)]
    createWorktreeFromProjectSource({
      rootPath: sourceProjectPath,
      label: sourceProject?.label ?? project.label ?? group.name,
    })
  }, [createWorktreeFromProjectSource, projectsById])

  const deleteWorktreeFromProjectGroup = React.useCallback((group: TabGroup) => {
    const project = group.projectId ? projectsById[group.projectId] : null
    if (!project?.rootPath || project.kind !== 'worktree') return
    if (worktreeDialogPendingRef.current) return
    worktreeDialogPendingRef.current = true

    const rootPath = project.rootPath
    void (async () => {
      try {
        const response = await window.browserShell.worktrees.deleteWithConfirmation({
          workspaceId: project.workspaceId,
          rootPath,
          label: group.name || project.label,
        })
        // The user confirmed deletion; if Radius no longer knows this worktree,
        // close its stale tab group. Do not attempt any additional file removal.
        if (!response.success && response.errorType !== 'not-found') {
          if (response.errorType !== 'cancelled') {
            console.warn('[worktrees] failed to delete worktree:', response.error)
          }
          return
        }
        if (!response.success) onWorktreeDeleted(group.id, rootPath)
      } catch (error: unknown) {
        console.warn('[worktrees] failed to delete worktree:', error)
      } finally {
        worktreeDialogPendingRef.current = false
      }
    })()
  }, [onWorktreeDeleted, projectsById])

  const worktreeDialogs = null

  return {
    createWorktreeFromProjectGroup,
    createWorktreeFromProjectSource,
    deleteWorktreeFromProjectGroup,
    worktreeDialogs,
  }
}
