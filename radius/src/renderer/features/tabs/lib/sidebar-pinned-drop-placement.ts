import { flattenLeaves, type TabSlotsState } from './tab-slots'

/** Convert the sidebar's tile cut to a native leaf cut without splitting a slot. */
export function pinnedDropLeafIndex(
  pinnedTabIds: readonly number[],
  layout: TabSlotsState,
  movingTabIds: ReadonlySet<number>,
  tileIndex: number,
): number {
  const slotByTab = new Map<number, string>()
  for (const slot of layout.slots) {
    for (const leaf of flattenLeaves(slot.root)) slotByTab.set(leaf.tabId, slot.id)
  }
  const remaining = pinnedTabIds.filter((id) => !movingTabIds.has(id))
  const tileSizes: number[] = []
  let previousSlot: string | undefined
  const seenSlots = new Set<string>()
  for (const id of remaining) {
    const slot = slotByTab.get(id)
    if (slot !== undefined && slot === previousSlot) {
      tileSizes[tileSizes.length - 1] += 1
    } else {
      if (slot !== undefined && seenSlots.has(slot)) {
        throw new Error('Pinned drop requires a coherent native split order')
      }
      tileSizes.push(1)
      if (slot !== undefined) seenSlots.add(slot)
    }
    previousSlot = slot
  }
  if (!Number.isInteger(tileIndex) || tileIndex < 0 || tileIndex > tileSizes.length) {
    throw new Error('Pinned drop target is no longer available')
  }
  return tileSizes.slice(0, tileIndex).reduce((sum, size) => sum + size, 0)
}
