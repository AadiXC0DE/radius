export type PinnedTabSlotEntryLike = {
  leaves: readonly { tabId: number }[]
  tab: { pinned: boolean }
}

export function filterStandalonePinnedTabSlotEntries<T extends PinnedTabSlotEntryLike>(
  entries: readonly T[],
  pinnedGroupTabIds: ReadonlySet<number>,
): T[] {
  return entries.filter((entry) =>
    // Standalone pinned tiles are a single-tab surface. Split slots stay in
    // the normal slot projection so pin/drop code never commits only the
    // representative leaf and strands the rest of the split block.
    entry.leaves.length === 1 &&
    entry.tab.pinned &&
    !entry.leaves.some((leaf) => pinnedGroupTabIds.has(leaf.tabId)),
  )
}
