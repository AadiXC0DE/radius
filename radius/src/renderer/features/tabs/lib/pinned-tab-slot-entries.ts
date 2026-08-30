export type PinnedTabSlotEntryLike = {
  leaves: readonly { tabId: number }[]
  tab: { pinned: boolean }
}

export function filterPinnedTabSlotEntries<T extends PinnedTabSlotEntryLike>(
  entries: readonly T[],
  pinnedGroupTabIds: ReadonlySet<number>,
): T[] {
  return entries.filter((entry) =>
    entry.tab.pinned &&
    !entry.leaves.some((leaf) => pinnedGroupTabIds.has(leaf.tabId)),
  )
}
