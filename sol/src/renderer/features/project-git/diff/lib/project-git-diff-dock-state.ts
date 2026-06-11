export interface ProjectGitDiffToggleDetail {
  action?: 'toggle' | 'open'
  browserTabId?: number
  initialFilePath?: string | null
  projectPath?: string | null
  projectLabel?: string | null
}

export interface ProjectGitDiffDockState {
  open: boolean
  initialFilePath: string | null
  projectPath: string | null
  projectLabel: string | null
}

export const CLOSED_PROJECT_GIT_DIFF_DOCK_STATE: ProjectGitDiffDockState = {
  open: false,
  initialFilePath: null,
  projectPath: null,
  projectLabel: null,
}

export function normalizedProjectGitDockString(value: string | null | undefined): string | null {
  const normalized = value?.trim()
  return normalized ? normalized : null
}

export function initialFilePathFromValue(value: string | null | undefined): string | null {
  return normalizedProjectGitDockString(value)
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
