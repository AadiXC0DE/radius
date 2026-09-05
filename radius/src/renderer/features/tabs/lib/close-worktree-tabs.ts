import type { WorktreeCloseTabsRequest } from '@shared/worktrees/contracts'

export async function closeWorktreeTabs<Snapshot extends { ids: number[] }>(
  request: WorktreeCloseTabsRequest,
  operations: {
    snapshot(): Snapshot
    close(tabIds: number[]): Promise<unknown>
    commit(snapshot: Snapshot, closedTabIds: number[]): void
  },
): Promise<void> {
  const before = operations.snapshot()
  const requested = new Set(request.tabIds)
  const tabIds = before.ids.filter((tabId) => requested.has(tabId))
  let failure: unknown
  try {
    if (tabIds.length > 0) await operations.close(tabIds)
  } catch (error) {
    failure = error
  }
  const after = operations.snapshot()
  const survivingIds = new Set(after.ids)
  operations.commit(after, tabIds.filter((tabId) => !survivingIds.has(tabId)))
  if (failure) throw failure
  if (tabIds.some((tabId) => survivingIds.has(tabId))) {
    throw new Error('Native close left worktree tabs open.')
  }
}
