import type { BrowserShellWorkspaceKind } from '@shared/worktrees/contracts'

export type BrowserShellWorkspaceMetadata = {
  kind?: BrowserShellWorkspaceKind | null
  workspaceKind?: BrowserShellWorkspaceKind | null
  workspaceId?: string | null
  sourceProjectPath?: string | null
}

function cleanOptionalString(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed ? trimmed : undefined
}

export function resolveWorkspaceKind(
  metadata: BrowserShellWorkspaceMetadata | null | undefined,
): BrowserShellWorkspaceKind | null {
  const explicitKind = metadata?.workspaceKind ?? metadata?.kind ?? null
  if (explicitKind === 'project' || explicitKind === 'worktree') return explicitKind
  const workspaceId = cleanOptionalString(metadata?.workspaceId)
  if (workspaceId?.startsWith('worktree:')) return 'worktree'
  return null
}

export function isWorktreeWorkspace(
  metadata: BrowserShellWorkspaceMetadata | null | undefined,
): boolean {
  return resolveWorkspaceKind(metadata) === 'worktree'
}

export function workspaceMetadataWithFallback(
  primary: BrowserShellWorkspaceMetadata | null | undefined,
  fallback: BrowserShellWorkspaceMetadata | null | undefined,
): BrowserShellWorkspaceMetadata {
  return {
    workspaceKind: resolveWorkspaceKind(primary) ?? resolveWorkspaceKind(fallback),
    workspaceId: cleanOptionalString(primary?.workspaceId) ?? cleanOptionalString(fallback?.workspaceId),
    sourceProjectPath: cleanOptionalString(primary?.sourceProjectPath)
      ?? cleanOptionalString(fallback?.sourceProjectPath),
  }
}

export function toAttachProjectWorkspaceOptions(
  metadata: BrowserShellWorkspaceMetadata | null | undefined,
): {
  workspaceKind?: BrowserShellWorkspaceKind
  workspaceId?: string
  sourceProjectPath?: string
} {
  const workspaceKind = resolveWorkspaceKind(metadata) ?? undefined
  const workspaceId = cleanOptionalString(metadata?.workspaceId)
  const sourceProjectPath = cleanOptionalString(metadata?.sourceProjectPath)
  return {
    ...(workspaceKind ? { workspaceKind } : {}),
    ...(workspaceId ? { workspaceId } : {}),
    ...(sourceProjectPath ? { sourceProjectPath } : {}),
  }
}

export function toRecentProjectWorkspaceOptions(
  metadata: BrowserShellWorkspaceMetadata | null | undefined,
): {
  kind?: BrowserShellWorkspaceKind
  workspaceId?: string
  sourceProjectPath?: string
} {
  const kind = resolveWorkspaceKind(metadata) ?? undefined
  const workspaceId = cleanOptionalString(metadata?.workspaceId)
  const sourceProjectPath = cleanOptionalString(metadata?.sourceProjectPath)
  return {
    ...(kind ? { kind } : {}),
    ...(workspaceId ? { workspaceId } : {}),
    ...(sourceProjectPath ? { sourceProjectPath } : {}),
  }
}
