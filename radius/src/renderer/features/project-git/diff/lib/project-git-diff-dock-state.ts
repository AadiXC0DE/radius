import type { ProjectGitDiffTurnFile } from './project-git-diff-panel-types'

export interface ProjectGitDiffToggleDetail {
  action?: 'toggle' | 'open'
  browserTabId?: number
  initialFilePath?: string | null
  projectPath?: string | null
  projectLabel?: string | null
  conversationId?: string | null
  turnId?: string | null
  turnFiles?: ProjectGitDiffTurnFile[]
}

export interface ProjectGitDiffDockState {
  open: boolean
  initialFilePath: string | null
  projectPath: string | null
  projectLabel: string | null
  conversationId: string | null
  turnId: string | null
  turnFiles: ProjectGitDiffTurnFile[]
}

export const CLOSED_PROJECT_GIT_DIFF_DOCK_STATE: ProjectGitDiffDockState = {
  open: false,
  initialFilePath: null,
  projectPath: null,
  projectLabel: null,
  conversationId: null,
  turnId: null,
  turnFiles: [],
}

export function normalizedProjectGitDockString(value: string | null | undefined): string | null {
  const normalized = value?.trim()
  return normalized ? normalized : null
}

export function initialFilePathFromValue(value: string | null | undefined): string | null {
  return normalizedProjectGitDockString(value)
}

export function turnIdFromValue(value: string | null | undefined): string | null {
  return normalizedProjectGitDockString(value)
}

export function turnFilesFromValue(value: ProjectGitDiffTurnFile[] | null | undefined): ProjectGitDiffTurnFile[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((file) => {
    const path = normalizedProjectGitDockString(file.path)
    if (!path) return []
    const projectPath = normalizedProjectGitDockString(file.projectPath)
    return [{
      path,
      ...(projectPath ? { projectPath } : {}),
      additions: Number.isFinite(file.additions) ? file.additions : 0,
      deletions: Number.isFinite(file.deletions) ? file.deletions : 0,
      ...(typeof file.displayDiffContent === 'string' ? { displayDiffContent: file.displayDiffContent } : {}),
      ...(typeof file.diffContent === 'string' ? { diffContent: file.diffContent } : {}),
      ...(typeof file.firstChangedLine === 'number' && Number.isFinite(file.firstChangedLine)
        ? { firstChangedLine: file.firstChangedLine }
        : {}),
    }]
  })
}

export function shouldAcceptProjectGitDiffToggle(
  detail: ProjectGitDiffToggleDetail | null | undefined,
  context: { browserTabId: number, projectPath?: string | null },
): boolean {
  if (detail?.browserTabId !== context.browserTabId) return false
  const requestedProjectPath = normalizedProjectGitDockString(detail.projectPath)
  const attachedProjectPath = normalizedProjectGitDockString(context.projectPath)
  return Boolean(requestedProjectPath && attachedProjectPath && requestedProjectPath === attachedProjectPath)
}

export function reconcileProjectGitDiffDockStateForProject(
  current: ProjectGitDiffDockState,
  projectPath?: string | null,
): ProjectGitDiffDockState {
  const attachedProjectPath = normalizedProjectGitDockString(projectPath)
  if (attachedProjectPath && (!current.open || current.projectPath === attachedProjectPath)) return current
  if (!current.open && !current.projectPath) return current
  return CLOSED_PROJECT_GIT_DIFF_DOCK_STATE
}
