export type SidebarPendingGroupDropCommitSource = {
  tabId: number
  tabIds?: readonly number[]
  targetGroupId: string | null
  targetGroupTabIndex?: number | null
  targetOrderIndex: number
}

export type SidebarPendingGroupDropMoveTarget = {
  groupId: string
  tabIndex?: number
} | null

export type SidebarPendingGroupDropCommit = {
  tabIds: number[]
  targetGroup: SidebarPendingGroupDropMoveTarget
  targetOrderIndex: number
}

export type MoveSidebarPendingGroupDrop = (
  tabIds: number[],
  targetOrderIndex: number,
  targetGroup: SidebarPendingGroupDropMoveTarget,
  options?: {
    operationId?: string
    onBeforeAuthoritativeSnapshotFold?: () => void
  },
) => SidebarPendingGroupDropCommitResult | null | Promise<SidebarPendingGroupDropCommitResult | null>

export type SidebarPendingGroupDropCommitResult = {
  acceptedRevision: number
}

export function resolveSidebarPendingGroupDropCommit(input: {
  pendingGroupDrop: SidebarPendingGroupDropCommitSource | null
  tabId: number
}): SidebarPendingGroupDropCommit | null {
  const { pendingGroupDrop, tabId } = input
  if (!pendingGroupDrop || pendingGroupDrop.tabId !== tabId) return null

  const tabIds = Array.from(new Set(pendingGroupDrop.tabIds ?? [tabId]))
  return {
    tabIds,
    targetGroup: pendingGroupDrop.targetGroupId
      ? {
          groupId: pendingGroupDrop.targetGroupId,
          tabIndex: pendingGroupDrop.targetGroupTabIndex ?? undefined,
        }
      : null,
    targetOrderIndex: pendingGroupDrop.targetOrderIndex,
  }
}

export async function commitSidebarPendingGroupDrop(input: {
  moveTabToSidebarSlot: MoveSidebarPendingGroupDrop
  onBeforeAuthoritativeSnapshotFold?: () => void
  operationId?: string
  pendingGroupDrop: SidebarPendingGroupDropCommitSource | null
  tabId: number
}): Promise<SidebarPendingGroupDropCommitResult | null> {
  const commit = resolveSidebarPendingGroupDropCommit({
    pendingGroupDrop: input.pendingGroupDrop,
    tabId: input.tabId,
  })
  if (!commit) return null

  return await input.moveTabToSidebarSlot(
    commit.tabIds,
    commit.targetOrderIndex,
    commit.targetGroup,
    {
      operationId: input.operationId,
      onBeforeAuthoritativeSnapshotFold: input.onBeforeAuthoritativeSnapshotFold,
    },
  )
}
