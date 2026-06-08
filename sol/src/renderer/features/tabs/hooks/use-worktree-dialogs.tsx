import React from 'react'

import { CreateWorktreeModal } from '@renderer/features/tabs/components/create-worktree-modal'
import { DeleteWorktreeModal } from '@renderer/features/tabs/components/delete-worktree-modal'
import type { useBrowserShellChatHost } from '@renderer/features/chat/host/browser-shell-chat-host'
import type { useContentViewRuntime } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type { TabGroup } from '@renderer/features/tabs/groups/tab-groups'
import { recentProjectsStore } from '@renderer/features/tabs/state/recent-projects-store'
import type { BrowserShellWorkspaceRecord } from '@shared/worktrees/contracts'

type ChatHost = ReturnType<typeof useBrowserShellChatHost>
type ContentViewRuntime = ReturnType<typeof useContentViewRuntime>

type CreateWorktreeDialogState = {
  defaultName: string
  error: string | null
  isCreating: boolean
  sourceProjectPath: string
}

type DeleteWorktreeDialogState = {
  groupId: string
  workspaceId?: string
  rootPath: string
  label: string
  error: string | null
  isDeleting: boolean
}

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

type UseWorktreeDialogsOptions = {
  attachProjectToBrowserTab: ChatHost['attachProjectToBrowserTab']
  projectsById: ChatHost['projectsById']
  tabExtrasById: ChatHost['tabExtrasById']
  runtime: ContentViewRuntime
}

type UseWorktreeDialogsResult = {
  createWorktreeFromProjectGroup: (group: TabGroup) => void
  deleteWorktreeFromProjectGroup: (group: TabGroup) => void
  /** The create/delete confirmation modals, rendered at the provider root. */
  worktreeDialogs: React.ReactNode
}

/**
 * Owns the "Create Worktree" / "Delete Worktree" dialog flows for project
 * groups: dialog state, the worktree IPC calls, recent-workspace + tab-group
 * reconciliation, and the modal rendering. Kept out of the tabs context so the
 * provider stays focused on wiring rather than this feature's orchestration.
 */
export function useWorktreeDialogs({
  attachProjectToBrowserTab,
  projectsById,
  tabExtrasById,
  runtime,
}: UseWorktreeDialogsOptions): UseWorktreeDialogsResult {
  const [createWorktreeDialog, setCreateWorktreeDialog] =
    React.useState<CreateWorktreeDialogState | null>(null)
  const [deleteWorktreeDialog, setDeleteWorktreeDialog] =
    React.useState<DeleteWorktreeDialogState | null>(null)

  const attachWorkspaceToTab = React.useCallback((
    browserTabId: number,
    workspace: BrowserShellWorkspaceRecord,
  ) => {
    attachProjectToBrowserTab(browserTabId, workspace.rootPath, workspace.label, {
      workspaceKind: workspace.kind,
      workspaceId: workspace.id,
      sourceProjectPath: workspace.sourceProjectPath,
    })
    recentProjectsStore.recordProjectOpen(workspace.rootPath, workspace.label, {
      kind: workspace.kind,
      workspaceId: workspace.id,
      sourceProjectPath: workspace.sourceProjectPath,
    })
  }, [attachProjectToBrowserTab])

  const createWorktreeFromProjectGroup = React.useCallback((group: TabGroup) => {
    const project = group.projectId ? projectsById[group.projectId] : null
    if (!project?.rootPath) return
    const sourceProjectPath = project.rootPath
    const baseLabel = project.label || group.name
    void (async () => {
      let takenLabels = new Set<string>()
      try {
        const response = await window.browserShell.worktrees.list()
        if (response.success) {
          takenLabels = new Set(response.worktrees.map((worktree) => worktreeNameKey(worktree.label)))
        }
      } catch {
        // Best-effort: fall back to the base suffix if listing fails. The main
        // process still rejects a duplicate nickname on create.
      }
      setCreateWorktreeDialog({
        defaultName: defaultWorktreeName(baseLabel, takenLabels),
        error: null,
        isCreating: false,
        sourceProjectPath,
      })
    })()
  }, [projectsById])

  const closeCreateWorktreeDialog = React.useCallback(() => {
    setCreateWorktreeDialog((current) => current?.isCreating ? current : null)
  }, [])

  const submitCreateWorktree = React.useCallback((name: string) => {
    const trimmedName = name.trim()
    if (!trimmedName) {
      setCreateWorktreeDialog((current) => current ? { ...current, error: 'Worktree name is required.' } : current)
      return
    }

    setCreateWorktreeDialog((current) => current ? { ...current, isCreating: true, error: null } : current)
    void (async () => {
      const current = createWorktreeDialog
      if (!current) return
      const protectedRootPaths = Array.from(new Set([
        current.sourceProjectPath,
        ...Object.values(tabExtrasById)
          .map((extras) => extras?.projectPath)
          .filter((projectPath): projectPath is string => Boolean(projectPath)),
      ]))
      const response = await window.browserShell.worktrees.create({
        sourceProjectPath: current.sourceProjectPath,
        label: trimmedName,
        startingState: 'head',
        protectedRootPaths,
      })
      if (!response.success) {
        setCreateWorktreeDialog((latest) => latest
          ? { ...latest, isCreating: false, error: response.error || 'Unable to create worktree.' }
          : latest)
        return
      }

      const tabId = await runtime.createTab()
      if (tabId === null) {
        setCreateWorktreeDialog((latest) => latest
          ? { ...latest, isCreating: false, error: 'Worktree was created, but Sol could not open a tab for it.' }
          : latest)
        return
      }
      attachWorkspaceToTab(tabId, response.workspace)
      setCreateWorktreeDialog(null)
    })().catch((error: unknown) => {
      setCreateWorktreeDialog((latest) => latest
        ? {
            ...latest,
            isCreating: false,
            error: error instanceof Error ? error.message : String(error),
          }
        : latest)
    })
  }, [attachWorkspaceToTab, createWorktreeDialog, runtime, tabExtrasById])

  const deleteWorktreeFromProjectGroup = React.useCallback((group: TabGroup) => {
    const project = group.projectId ? projectsById[group.projectId] : null
    if (!project?.rootPath || project.kind !== 'worktree') return
    setDeleteWorktreeDialog({
      groupId: group.id,
      workspaceId: project.workspaceId,
      rootPath: project.rootPath,
      label: project.label || group.name,
      error: null,
      isDeleting: false,
    })
  }, [projectsById])

  const closeDeleteWorktreeDialog = React.useCallback(() => {
    setDeleteWorktreeDialog((current) => current?.isDeleting ? current : null)
  }, [])

  const confirmDeleteWorktree = React.useCallback(() => {
    setDeleteWorktreeDialog((current) => current ? { ...current, isDeleting: true, error: null } : current)
    void (async () => {
      const current = deleteWorktreeDialog
      if (!current) return
      const response = await window.browserShell.worktrees.delete({
        workspaceId: current.workspaceId,
        rootPath: current.rootPath,
      })
      if (!response.success) {
        setDeleteWorktreeDialog((latest) => latest
          ? { ...latest, isDeleting: false, error: response.error || 'Unable to delete worktree.' }
          : latest)
        return
      }
      // The folder is gone — close the projected group (and its tabs) and drop
      // the workspace from the recent list so it can't be reopened.
      runtime.deleteTabGroup(current.groupId)
      recentProjectsStore.remove(current.rootPath)
      setDeleteWorktreeDialog(null)
    })().catch((error: unknown) => {
      setDeleteWorktreeDialog((latest) => latest
        ? {
            ...latest,
            isDeleting: false,
            error: error instanceof Error ? error.message : String(error),
          }
        : latest)
    })
  }, [deleteWorktreeDialog, runtime])

  const worktreeDialogs = (
    <>
      {createWorktreeDialog ? (
        <CreateWorktreeModal
          defaultName={createWorktreeDialog.defaultName}
          error={createWorktreeDialog.error}
          isCreating={createWorktreeDialog.isCreating}
          onClose={closeCreateWorktreeDialog}
          onSubmit={submitCreateWorktree}
        />
      ) : null}
      {deleteWorktreeDialog ? (
        <DeleteWorktreeModal
          worktreeLabel={deleteWorktreeDialog.label}
          error={deleteWorktreeDialog.error}
          isDeleting={deleteWorktreeDialog.isDeleting}
          onClose={closeDeleteWorktreeDialog}
          onConfirm={confirmDeleteWorktree}
        />
      ) : null}
    </>
  )

  return { createWorktreeFromProjectGroup, deleteWorktreeFromProjectGroup, worktreeDialogs }
}
