import type { ActiveConversationIdentity, ProjectRecord } from '../context/chat-conversations-state'
import type { TabGroup } from '@renderer/features/tabs/groups/tab-groups'
import type { BrowserShellTabExtras } from '@renderer/features/tabs/state/tab-extras-store'
import { tabGroupProjectContext, tabProjectFromExtras } from '@renderer/features/tabs/lib/tab-project-context'
import { normalizeProjectRootPath } from './chat-project-domain'
import { recordChatDeliveryDiagnostic, type ChatWorkspaceEntryPoint } from '@shared/observability/chat-delivery-diagnostics'

/** Resolve once, before creating a new tab/conversation. Existing conversations
 * retain their own workspace when moved or reopened in another group. */
export function resolveNewChatWorkspace({
  browserTabId, tabGroups, extras, readProject, entryPoint,
}: {
  browserTabId: number
  tabGroups: readonly TabGroup[]
  extras: BrowserShellTabExtras | undefined
  readProject: (id: string) => ProjectRecord | undefined
  entryPoint: ChatWorkspaceEntryPoint
}): BrowserShellTabExtras {
  const group = tabGroups.find(group => group.tabIds.includes(browserTabId))
  const { groupProjectId, groupProject } = tabGroupProjectContext(group, extras, readProject)
  if (group?.kind === 'project-chat' && (!groupProjectId || !groupProject)) {
    recordChatDeliveryDiagnostic('workspace.unresolved', { browserTabId, entryPoint, reason: 'group-project-unavailable' })
    throw new Error('The attached workspace could not be resolved. Reopen the workspace and try again.')
  }
  const project = groupProject ?? tabProjectFromExtras(extras)
  const projectPath = project ? normalizeProjectRootPath(project.projectPath) : undefined
  const matchingExtras = project && extras?.projectPath &&
    normalizeProjectRootPath(extras.projectPath) === normalizeProjectRootPath(project.projectPath)
      ? extras : undefined
  const scope: BrowserShellTabExtras = {
    profileId: extras?.profileId,
    browsingSessionId: extras?.browsingSessionId,
    ...(project ? {
      ...project,
      projectPath,
      persistenceRootPath: projectPath,
      worktreeStatus: matchingExtras?.worktreeStatus,
      worktreeRetrying: matchingExtras?.worktreeRetrying,
    } : {}),
  }
  recordChatDeliveryDiagnostic('workspace.resolved', {
    browserTabId, entryPoint,
    workspaceSource: groupProjectId ? 'group' : project ? 'tab' : 'scratch',
    workspaceKind: project?.workspaceKind ?? (project ? 'project' : 'scratch'),
    correctedTabProject: Boolean(groupProjectId && extras?.projectPath && !matchingExtras),
  })
  return scope
}

/** Check the actual conversation binding, not just the new pane's placement. */
export function assertNewChatWorkspace(
  expected: BrowserShellTabExtras,
  identity: ActiveConversationIdentity,
  actual: BrowserShellTabExtras | undefined,
  entryPoint: ChatWorkspaceEntryPoint,
): void {
  if (!expected.projectPath) return
  const cwdMatches = identity.conversation.workspace?.kind === 'project' &&
    identity.conversation.workspace.cwdPath === expected.projectPath
  const metadataMatches = actual?.projectPath === expected.projectPath &&
    (!expected.workspaceKind || actual.workspaceKind === expected.workspaceKind) &&
    (!expected.workspaceId || actual.workspaceId === expected.workspaceId) &&
    (!expected.sourceProjectPath || actual.sourceProjectPath === expected.sourceProjectPath)
  recordChatDeliveryDiagnostic(cwdMatches && metadataMatches ? 'workspace.bound' : 'workspace.binding_mismatch', {
    browserTabId: identity.browserTabId, conversationId: identity.conversation.id, entryPoint,
    workspaceKind: expected.workspaceKind ?? 'project', cwdMatches, metadataMatches,
  })
  if (!cwdMatches || !metadataMatches) {
    throw new Error('The new chat could not be bound to its workspace. Reopen the workspace and try again.')
  }
}
