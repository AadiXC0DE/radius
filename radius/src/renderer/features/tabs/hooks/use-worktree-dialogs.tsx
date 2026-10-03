import React from 'react'


import type { TabGroup } from '@renderer/features/tabs/groups/tab-groups'
import type {
  CreatedWorktreeCommandValue,
  ProjectWorkspaceCommandResult,
} from '@renderer/features/tabs/runtime/project-workspace-command'
import {
  rendererProjectCommandService,
} from '@renderer/features/tabs/runtime/renderer-project-command-service'

export type {
  OpenedWorktreeWorkspaceTab,
  WorktreeCreationSource,
  WorktreeWorkspaceOpenOptions,
} from '@renderer/features/tabs/runtime/project-workspace-service'

type UseWorktreeDialogsResult = {
  createWorktreeFromProjectGroup: (
    group: TabGroup,
  ) => Promise<ProjectWorkspaceCommandResult<CreatedWorktreeCommandValue>>
  createWorktreeFromProjectSection: (section: {
    groupIds: readonly string[]
    rootPath: string
    title?: string | null
  }) => Promise<ProjectWorkspaceCommandResult<CreatedWorktreeCommandValue>>
  creatingWorktreeRootPath: string | null
  deleteWorktreeFromProjectGroup: (
    group: Parameters<typeof rendererProjectCommandService.deleteWorktreeFromProjectGroup>[0],
  ) => Promise<ProjectWorkspaceCommandResult>
  renameTabGroup: typeof rendererProjectCommandService.renameTabGroup
  /** Reserved for renderer-owned dialogs that still need provider-root placement. */
  worktreeDialogs: React.ReactNode
}

/**
 * Temporary React subscription adapter for legacy project/worktree UI. The
 * command service and its runtime binding no longer live in this hook.
 */
export function useWorktreeDialogs(
): UseWorktreeDialogsResult {
  const snapshot = React.useSyncExternalStore(
    rendererProjectCommandService.subscribe,
    rendererProjectCommandService.getSnapshot,
    rendererProjectCommandService.getSnapshot,
  )

  return {
    createWorktreeFromProjectGroup: rendererProjectCommandService.createWorktreeFromProjectGroup,
    createWorktreeFromProjectSection: rendererProjectCommandService.createWorktreeFromProjectSection,
    creatingWorktreeRootPath: snapshot.creatingWorktreeRootPath,
    deleteWorktreeFromProjectGroup: rendererProjectCommandService.deleteWorktreeFromProjectGroup,
    renameTabGroup: rendererProjectCommandService.renameTabGroup,
    worktreeDialogs: null,
  }
}
