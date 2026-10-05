import type { ProjectRecord } from '@renderer/features/chat/context/chat-conversations-state'
import { projectIdForRootPath } from '@renderer/features/chat/lib/chat-project-domain'
import { isProjectFolderTabGroup, type TabGroup } from '@renderer/features/tabs/groups/tab-groups'
import type { BrowserShellTabExtras } from '@renderer/features/tabs/state/tab-extras-store'

export type TabProject = Pick<BrowserShellTabExtras,
  'profileId' | 'projectLabel' | 'persistenceRootPath' | 'workspaceKind' | 'workspaceId' | 'sourceProjectPath'> & {
  projectPath: string
}

export function tabProjectFromExtras(extras: BrowserShellTabExtras | undefined): TabProject | undefined {
  const projectPath = extras?.projectPath?.trim()
  return projectPath ? {
    projectPath,
    projectLabel: extras?.projectLabel,
    profileId: extras?.profileId,
    persistenceRootPath: extras?.persistenceRootPath ?? projectPath,
    workspaceKind: extras?.workspaceKind,
    workspaceId: extras?.workspaceId,
    sourceProjectPath: extras?.sourceProjectPath,
  } : undefined
}

/** Native membership identifies the group; the project folder owns its cwd.
 * A web tab moved into the group may have no metadata, or a different project. */
export function tabGroupProjectContext(
  group: TabGroup | undefined,
  extras: BrowserShellTabExtras | undefined,
  readProject?: (projectId: string) => ProjectRecord | undefined,
): { groupProjectId?: string; groupProject?: TabProject } {
  if (!group) return {}
  const project = tabProjectFromExtras(extras)
  const groupProjectId = isProjectFolderTabGroup(group) ? group.projectId : undefined
  const folder = groupProjectId ? readProject?.(groupProjectId) : undefined
  const folderPath = folder?.rootPath.trim()
  const matchingProject = project && projectIdForRootPath(project.projectPath) === groupProjectId
    ? project : undefined
  const groupProject = groupProjectId ? (folder && folderPath ? {
    projectPath: folderPath,
    projectLabel: folder.label,
    profileId: extras?.profileId,
    persistenceRootPath: folderPath,
    workspaceKind: folder.kind ?? group.workspaceKind ?? matchingProject?.workspaceKind,
    workspaceId: folder.workspaceId ?? matchingProject?.workspaceId,
    sourceProjectPath: folder.sourceProjectPath ?? matchingProject?.sourceProjectPath,
  } : matchingProject) : project
  return {
    ...(groupProject ? { groupProject } : {}),
    // Preserve unresolved folder identity so callers can fail closed, not use Home.
    ...(groupProjectId ? { groupProjectId } : {}),
  }
}
