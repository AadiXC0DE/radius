import type { ProjectRecord } from '@renderer/features/chat/context/chat-conversations-state'
import { NEWTAB_URL } from '@shared/internal-pages/urls'

export type WorkspaceTabDescriptor = {
  id?: string
  rootPath: string
  label: string
  kind?: ProjectRecord['kind']
  workspaceId?: string
  sourceProjectPath?: string
}

export function workspaceIdForTabDescriptor(workspace: WorkspaceTabDescriptor): string | undefined {
  return workspace.workspaceId ?? workspace.id
}

export function workspaceLabelForTabDescriptor(workspace: WorkspaceTabDescriptor): string {
  const explicit = workspace.label.trim()
  if (explicit) return explicit
  const normalized = workspace.rootPath.replace(/[\\/]+$/, '')
  return normalized.split(/[\\/]/).pop() || workspace.rootPath
}

export function buildAttachedWorkspaceNewtabUrl(workspace: WorkspaceTabDescriptor): string {
  const url = new URL(NEWTAB_URL)
  url.searchParams.set('projectAttached', '1')
  url.searchParams.set('projectLabel', workspaceLabelForTabDescriptor(workspace))
  return url.toString()
}

export function projectToWorkspaceTabDescriptor(project: ProjectRecord): WorkspaceTabDescriptor {
  return {
    rootPath: project.rootPath,
    label: project.label,
    kind: project.kind,
    workspaceId: project.workspaceId,
    sourceProjectPath: project.sourceProjectPath,
  }
}
