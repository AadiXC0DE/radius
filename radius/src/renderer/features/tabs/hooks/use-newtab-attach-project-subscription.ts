import * as React from 'react'
import type { BrowserShellWorkspaceKind } from '@shared/worktrees/contracts'
import {
  applyFileAttachmentToNewtabPage,
  postProjectBranchesToNewtabPage,
  type NewtabHostWebContents,
} from '@renderer/features/tabs/internal-pages/newtab-host-bridge'
import {
  subscribeToNewtabAttachFiles,
  subscribeToNewtabAttachProject,
  subscribeToNewtabRemoveProject,
  subscribeToNewtabSelectRecentProject,
} from '@renderer/features/tabs/internal-pages/newtab-events'
import { cacheProjectGitSurfaceStatus } from '@renderer/features/tabs/internal-pages/project-git-surface-state'
import { toAttachProjectWorkspaceOptions } from '@renderer/features/workspaces/lib/workspace-metadata'
import type { WebContentsHandle } from '../runtime/tab-manager'

function getProjectLabel(projectPath: string): string {
  const normalized = projectPath.replace(/[\\/]+$/, '')
  return normalized.split(/[\\/]/).pop() || projectPath
}

/**
 * Inbound subscriptions for the newtab's user actions: attach files,
 * attach project, remove project, select a recent project. Each handler
 * delegates project attachment to the tabs provider, whose attach callback owns
 * tab extras, project grouping, and recent-workspace persistence. The
 * consolidated `useNewtabSnapshotBridge` then fans the new state out to every
 * mounted newtab page automatically — no explicit per-feature push is needed here.
 *
 * Two exceptions remain:
 * - `file-attachment:updated` still flows directly to the page (no
 *   matching store; the payload only lives in newtab-page state).
 * - The project-git status response is posted directly after attach so
 *   the workflow hook on the page can react immediately. The
 *   `useNewtabProjectGitBridge` owns the bidirectional channel.
 */
export function useNewtabAttachProjectSubscription(
  attachProjectToBrowserTab: (
    browserTabId: number,
    projectPath: string,
    projectLabel?: string,
    options?: {
      workspaceKind?: BrowserShellWorkspaceKind
      workspaceId?: string
      sourceProjectPath?: string
    },
  ) => void,
  detachProjectFromBrowserTab: (browserTabId: number) => void,
  getWebContentsById: (tabId: number | null | undefined) => WebContentsHandle | null,
) {
  // Latest-ref pattern (mirrors `useBrowserShortcut`): assign during render
  // so the window-level subscription below stays mounted across re-renders
  // while still seeing the latest props. Refs don't trigger re-renders, so
  // this is safe outside an effect.
  const attachRef = React.useRef(attachProjectToBrowserTab)
  const detachRef = React.useRef(detachProjectFromBrowserTab)
  const getWebContentsByIdRef = React.useRef(getWebContentsById)
  attachRef.current = attachProjectToBrowserTab
  detachRef.current = detachProjectFromBrowserTab
  getWebContentsByIdRef.current = getWebContentsById

  React.useEffect(() => {
    const resolveWebContents = (browserTabId: number) =>
      getWebContentsByIdRef.current(browserTabId) as NewtabHostWebContents | null

    const unsubscribeFiles = subscribeToNewtabAttachFiles(({ browserTabId }) => {
      void window.browserShell.pickAgentFiles().then(async (result) => {
        const fileNames = result.success
          ? result.paths.map((filePath) => filePath.split(/[\\/]/).pop() || filePath)
          : []
        const webContents = resolveWebContents(browserTabId)
        if (webContents) {
          // `attachments` contains every supported picked file (including
          // images); the legacy image-only field is only a compatibility
          // fallback for older main-process responses.
          const attachments = result.success
            ? result.attachments ?? result.imageAttachments ?? []
            : []
          await applyFileAttachmentToNewtabPage(webContents, {
            fileNames,
            imageAttachments: attachments,
          })
        }
      })
    })

    const unsubscribeAttach = subscribeToNewtabAttachProject(({ browserTabId }) => {
      void window.browserShell.pickAgentProjectDirectory().then(async (result) => {
        if (!result.success || !result.path) return
        const projectLabel = getProjectLabel(result.path)
        attachRef.current(browserTabId, result.path, projectLabel)
        const webContents = resolveWebContents(browserTabId)
        if (webContents) {
          const branchStatus = await window.browserShell.projectGit.status({ projectPath: result.path })
          cacheProjectGitSurfaceStatus(branchStatus)
          postProjectBranchesToNewtabPage(webContents, branchStatus)
        }
      })
    })

    const unsubscribeRemove = subscribeToNewtabRemoveProject(({ browserTabId }) => {
      detachRef.current(browserTabId)
    })

    const unsubscribeSelectRecent = subscribeToNewtabSelectRecentProject(
      ({ browserTabId, path, label, kind, workspaceId, sourceProjectPath }) => {
        const workspaceMetadata = {
          kind,
          workspaceId,
          sourceProjectPath,
        }
        attachRef.current(browserTabId, path, label, toAttachProjectWorkspaceOptions(workspaceMetadata))
      },
    )

    return () => {
      unsubscribeFiles()
      unsubscribeAttach()
      unsubscribeRemove()
      unsubscribeSelectRecent()
    }
  }, [])
}
