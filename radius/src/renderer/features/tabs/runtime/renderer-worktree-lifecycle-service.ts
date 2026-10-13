import { projectIdForRootPath } from '@renderer/features/chat/lib/chat-project-domain'
import { browserShellMetadataWithTabExtras, browserShellTabExtrasStore } from '../state/tab-extras-store'
import { workspaceGroupLabelForStatus } from '../lib/workspace-tab-descriptor'
import type { BrowserShellWorkspaceRecord, BrowserShellWorktreeStatus } from '@shared/worktrees/contracts'
import type { ProjectTabBindingPublisher } from './project-tab-binding-service'
import type { RendererProjectCommandContext } from './renderer-project-command-service'
import type { OpenedWorktreeWorkspaceTab } from './project-workspace-service'

/** Publishes lifecycle metadata only after the engine accepts the group update. */
export class RendererWorktreeLifecycleService {
  constructor(
    private readonly context: () => RendererProjectCommandContext | null,
    private readonly bindings: ProjectTabBindingPublisher,
  ) {}

  async publish(result: OpenedWorktreeWorkspaceTab, workspace: BrowserShellWorkspaceRecord | null,
    status: BrowserShellWorktreeStatus, error?: string): Promise<void> {
    const context = this.context()
    if (!context?.getWebContentsById(result.tabId)) return
    const group = context.tabGroups.find((candidate) => candidate.id === result.groupId && candidate.tabIds.includes(result.tabId))
    if (!group) return
    const extras = browserShellTabExtrasStore.getSnapshot()
    const previousWorkspaceId = extras[result.tabId]?.workspaceId
    const tabIds = group.tabIds.filter((tabId) => tabId === result.tabId
      || (previousWorkspaceId && extras[tabId]?.workspaceId === previousWorkspaceId))
    const patch = {
      ...(workspace ? {
        projectPath: workspace.rootPath, projectLabel: workspace.label,
        persistenceRootPath: workspace.rootPath, workspaceKind: workspace.kind,
        workspaceId: workspace.id, sourceProjectPath: workspace.sourceProjectPath,
      } : {}),
      worktreeStatus: status, worktreeError: error, worktreeRetrying: status === 'creating' && !workspace,
    }
    const name = workspaceGroupLabelForStatus(workspace?.label ?? extras[result.tabId]?.projectLabel ?? group.name, status)
    const tabMetadata = tabIds.flatMap((tabId) => {
      const tab = context.tabs.find((candidate) => candidate.tabId === tabId)
      return tab ? [{ tabId, metadata: browserShellMetadataWithTabExtras(tab.metadata,
        { ...extras[tabId], ...patch }, tab.pinned, group.id) }] : []
    })
    const committed = await context.commitNativeWorktreeRename({ groupId: group.id, name,
      ...(workspace ? { project: { projectId: projectIdForRootPath(workspace.rootPath), workspaceKind: workspace.kind } } : {}),
      operationId: `worktree-lifecycle:${crypto.randomUUID()}`, tabMetadata })
    if (!committed) throw new Error('The native worktree lifecycle update was rejected.')
    const current = this.context()
    const currentGroup = current?.tabGroups.find((candidate) => candidate.id === group.id)
    const liveTabIds = tabIds.filter((tabId) => current?.getWebContentsById(tabId)
      && currentGroup?.tabIds.includes(tabId)
      && [previousWorkspaceId, ...(workspace ? [workspace.id] : [])]
        .includes(browserShellTabExtrasStore.getExtras(tabId)?.workspaceId))
    if (!liveTabIds.includes(result.tabId)) return
    if (workspace) this.bindings.rename(liveTabIds, workspace)
    browserShellTabExtrasStore.updateMany(liveTabIds.map((tabId) => ({ tabId, patch })))
  }

  resolveFailure(browserTabId: number, workspaceId: string) {
    const context = this.context()
    const extras = browserShellTabExtrasStore.getExtras(browserTabId)
    if (!context?.getWebContentsById(browserTabId) || extras?.workspaceId !== workspaceId
      || extras.workspaceKind !== 'worktree' || extras.worktreeStatus !== 'failed' || extras.worktreeRetrying) return null
    const group = context.tabGroups.find((candidate) => candidate.tabIds.includes(browserTabId))
    if (group && (group.kind !== 'project-chat' || group.projectId !== projectIdForRootPath(extras.projectPath ?? ''))) return null
    return { context, extras, group }
  }
}
