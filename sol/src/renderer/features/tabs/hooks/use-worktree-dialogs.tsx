import React from 'react'

import type { useBrowserShellChatHost } from '@renderer/features/chat/host/browser-shell-chat-host'
import type { useContentViewRuntime } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type { TabGroup } from '@renderer/features/tabs/groups/tab-groups'
import { recentProjectsStore } from '@renderer/features/tabs/state/recent-projects-store'
import type { BrowserShellWorkspaceRecord } from '@shared/worktrees/contracts'

type ChatHost = ReturnType<typeof useBrowserShellChatHost>
type ContentViewRuntime = ReturnType<typeof useContentViewRuntime>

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
  /** Reserved for renderer-owned dialogs that still need provider-root placement. */
  worktreeDialogs: React.ReactNode
}

/**
 * Owns the "Create Worktree" and "Delete Worktree" native prompt flows for project
 * groups: the worktree IPC calls and recent-workspace + tab-group reconciliation.
 * Kept out of the tabs context so the provider stays focused on wiring rather
 * than this feature's orchestration.
 */
export function useWorktreeDialogs({
  attachProjectToBrowserTab,
  projectsById,
  tabExtrasById,
  runtime,
}: UseWorktreeDialogsOptions): UseWorktreeDialogsResult {
  const worktreeDialogPendingRef = React.useRef(false)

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
    if (worktreeDialogPendingRef.current) return
    worktreeDialogPendingRef.current = true

    const sourceProjectPath = project.rootPath
    const baseLabel = project.label || group.name
    void (async () => {
      try {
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

        const protectedRootPaths = Array.from(new Set([
          sourceProjectPath,
          ...Object.values(tabExtrasById)
            .map((extras) => extras?.projectPath)
            .filter((projectPath): projectPath is string => Boolean(projectPath)),
        ]))

        const response = await window.browserShell.worktrees.createWithDialog({
          sourceProjectPath,
          defaultLabel: defaultWorktreeName(baseLabel, takenLabels),
          startingState: 'head',
          protectedRootPaths,
        })
        if (!response.success) {
          if (response.errorType !== 'cancelled') {
            console.warn('[worktrees] failed to create worktree:', response.error)
          }
          return
        }

        const tabId = await runtime.createTab()
        if (tabId === null) {
          console.warn('[worktrees] worktree was created, but Sol could not open a tab for it.')
          return
        }
        attachWorkspaceToTab(tabId, response.workspace)
      } catch (error: unknown) {
        console.warn('[worktrees] failed to create worktree:', error)
      } finally {
        worktreeDialogPendingRef.current = false
      }
    })()
  }, [attachWorkspaceToTab, projectsById, runtime, tabExtrasById])

  const deleteWorktreeFromProjectGroup = React.useCallback((group: TabGroup) => {
    const project = group.projectId ? projectsById[group.projectId] : null
    if (!project?.rootPath || project.kind !== 'worktree') return
    if (worktreeDialogPendingRef.current) return
    worktreeDialogPendingRef.current = true

    const groupId = group.id
    const rootPath = project.rootPath
    void (async () => {
      try {
        const response = await window.browserShell.worktrees.deleteWithConfirmation({
          workspaceId: project.workspaceId,
          rootPath,
          label: project.label || group.name,
        })
        if (!response.success) {
          if (response.errorType !== 'cancelled') {
            console.warn('[worktrees] failed to delete worktree:', response.error)
          }
          return
        }
        // The folder is gone — close the projected group (and its tabs) and drop
        // the workspace from the recent list so it can't be reopened.
        runtime.deleteTabGroup(groupId)
        recentProjectsStore.remove(rootPath)
      } catch (error: unknown) {
        console.warn('[worktrees] failed to delete worktree:', error)
      } finally {
        worktreeDialogPendingRef.current = false
      }
    })()
  }, [projectsById, runtime])

  const worktreeDialogs = null

  return { createWorktreeFromProjectGroup, deleteWorktreeFromProjectGroup, worktreeDialogs }
}
