import type { ProjectRecord } from '@renderer/features/chat/context/chat-conversations-state'
import { normalizeProjectRootPath } from '@renderer/features/chat/lib/chat-project-domain'
import { NEWTAB_URL } from '@shared/internal-pages/urls'
import type { BrowserShellRecentWorkspaceRecord } from '@shared/workspaces/recent-workspaces'
import type { BrowserShellWorkspaceRecord } from '@shared/worktrees/contracts'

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

export function workspaceTabDescriptorForProjectPath(
  projectPath: string,
  options: {
    recentWorkspaces?: readonly BrowserShellRecentWorkspaceRecord[]
    worktrees?: readonly BrowserShellWorkspaceRecord[]
  } = {},
): WorkspaceTabDescriptor {
  const normalizedPath = normalizeProjectRootPath(projectPath)
  const matchesPath = (candidate: string | null | undefined) =>
    Boolean(candidate && normalizeProjectRootPath(candidate) === normalizedPath)
  const worktree = options.worktrees?.find((candidate) =>
    matchesPath(candidate.rootPath) || matchesPath(candidate.worktree?.path)
  )
  if (worktree) {
    return {
      id: worktree.id,
      rootPath: normalizeProjectRootPath(worktree.rootPath),
      label: worktree.label,
      kind: 'worktree',
      workspaceId: worktree.id,
      sourceProjectPath: worktree.sourceProjectPath,
    }
  }

  const recent = options.recentWorkspaces?.find((candidate) => matchesPath(candidate.path))
  if (recent) {
    return {
      rootPath: normalizedPath,
      label: recent.name,
      kind: recent.kind ?? 'project',
      workspaceId: recent.workspaceId,
      sourceProjectPath: recent.sourceProjectPath,
    }
  }

  return {
    rootPath: normalizedPath,
    label: workspaceLabelForTabDescriptor({ rootPath: normalizedPath, label: '' }),
    kind: 'project',
  }
}
