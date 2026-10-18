import { projectIdForRootPath } from '@renderer/features/chat/lib/chat-project-domain'
import { recordChatDeliveryDiagnostic } from '@shared/observability/chat-delivery-diagnostics'
import { browserShellMetadataWithTabExtras, browserShellTabExtrasStore } from '../state/tab-extras-store'
import { workspaceGroupLabelForStatus } from '../lib/workspace-tab-descriptor'
import type { BrowserShellWorkspaceRecord, BrowserShellWorktreeStatus } from '@shared/worktrees/contracts'
import type { ProjectTabBindingPublisher } from './project-tab-binding-service'
import type { RendererProjectCommandContext } from './renderer-project-command-service'
import type { OpenedWorktreeWorkspaceTab } from './project-workspace-service'
import { isNativeTabRevisionConflict } from '../workspace/native-tab-transaction-errors'

/** Publishes lifecycle metadata only after the engine accepts the group update. */
export class RendererWorktreeLifecycleService {
  constructor(
    private readonly context: () => RendererProjectCommandContext | null,
    private readonly bindings: ProjectTabBindingPublisher,
  ) {}

  async publish(result: OpenedWorktreeWorkspaceTab, workspace: BrowserShellWorkspaceRecord | null,
    status: BrowserShellWorktreeStatus, error?: string): Promise<void> {
    const owner = {
      workspaceId: browserShellTabExtrasStore.getExtras(result.tabId)?.workspaceId,
      operationId: `worktree-lifecycle:${crypto.randomUUID()}`,
    }
    for (let attempt = 0; ; attempt += 1) {
      try {
        await this.publishAttempt(result, workspace, status, error, owner)
        return
      } catch (failure) {
        const retrying = isNativeTabRevisionConflict(failure) && attempt < 3
        recordChatDeliveryDiagnostic(retrying ? 'worktree.retry' : 'worktree.failed', {
          browserTabId: result.tabId, groupId: result.groupId, operationId: owner.operationId,
          attempt: attempt + 1, status, retrying,
          reason: isNativeTabRevisionConflict(failure) ? 'revision-conflict' : 'rejected',
        })
        if (!retrying) throw failure
        // Let the rejected transaction's newer native snapshot reach the
        // renderer, then rebuild and revalidate the workspace-bound intent.
        await new Promise<void>(resolve => setTimeout(resolve, 0))
      }
    }
  }

  private async publishAttempt(result: OpenedWorktreeWorkspaceTab, workspace: BrowserShellWorkspaceRecord | null,
    status: BrowserShellWorktreeStatus, error: string | undefined,
    owner: { workspaceId: string | undefined; operationId: string }): Promise<void> {
    const context = this.context()
    if (!context?.getWebContentsById(result.tabId)) return
    if (browserShellTabExtrasStore.getExtras(result.tabId)?.workspaceId !== owner.workspaceId) return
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
      operationId: owner.operationId, tabMetadata })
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
    recordChatDeliveryDiagnostic('worktree.settled', {
      browserTabId: result.tabId, groupId: result.groupId, operationId: owner.operationId, status,
    })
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
