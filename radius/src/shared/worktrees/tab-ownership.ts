import type { WorktreeTabScope } from './contracts'

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function normalizeRoot(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined
  return value.trim().replace(/\\/g, '/').replace(/\/+$/, '') || '/'
}

export function worktreeOwnsProject(scope: WorktreeTabScope, projectId: unknown): boolean {
  if (typeof projectId !== 'string' || !projectId.startsWith('project:')) return false
  try {
    return normalizeRoot(decodeURIComponent(projectId.slice('project:'.length))) === normalizeRoot(scope.rootPath)
  } catch {
    return false
  }
}

export function worktreeOwnsTabMetadata(scope: WorktreeTabScope, metadata: unknown): boolean {
  const extras = record(record(record(metadata)?.radius)?.tabExtras)
  if (!extras) return false
  if (scope.workspaceId && extras.workspaceId === scope.workspaceId) return true
  const root = normalizeRoot(scope.rootPath)
  return root !== undefined && [extras.projectPath, extras.persistenceRootPath, record(extras.git)?.worktreePath]
    .some((candidate) => normalizeRoot(candidate) === root)
}

export function worktreeOwnsGroupMetadata(scope: WorktreeTabScope, metadata: unknown): boolean {
  return worktreeOwnsProject(scope, record(record(record(metadata)?.radius)?.group)?.projectId)
}

export function worktreeScopeFromTabMetadata(metadata: unknown): WorktreeTabScope | null {
  const extras = record(record(record(metadata)?.radius)?.tabExtras)
  if (extras?.workspaceKind !== 'worktree') return null
  const rootPath = normalizeRoot(extras.projectPath)
  if (!rootPath) return null
  return { rootPath, workspaceId: typeof extras.workspaceId === 'string' ? extras.workspaceId : '' }
}

export function worktreeScopeFromGroupMetadata(metadata: unknown): WorktreeTabScope | null {
  const group = record(record(record(metadata)?.radius)?.group)
  if (group?.workspaceKind !== 'worktree' || typeof group.projectId !== 'string' ||
    !group.projectId.startsWith('project:')) return null
  try {
    const rootPath = normalizeRoot(decodeURIComponent(group.projectId.slice('project:'.length)))
    return rootPath ? { workspaceId: '', rootPath } : null
  } catch {
    return null
  }
}
