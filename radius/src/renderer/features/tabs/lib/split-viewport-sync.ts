import {
  flattenLeaves,
  type TabSlotsState,
} from '@renderer/features/tabs/lib/tab-slots'

type SyncableContentViewElement = Pick<ContentViewElement, 'syncViewportRect'>

export interface SplitViewportRectSyncResult {
  readonly attemptedCellIds: string[]
  readonly syncedCellIds: string[]
  readonly missingCellIds: string[]
  readonly failedCellIds: string[]
}

export type SplitViewportCellResolver = (
  cellId: string,
) => SyncableContentViewElement | null | undefined

export function syncSplitViewportRectsForLayout(
  layout: TabSlotsState,
  resolveCell: SplitViewportCellResolver,
): SplitViewportRectSyncResult {
  const attemptedCellIds: string[] = []
  const syncedCellIds: string[] = []
  const missingCellIds: string[] = []
  const failedCellIds: string[] = []

  for (const slot of layout.slots) {
    for (const leaf of flattenLeaves(slot.root)) {
      attemptedCellIds.push(leaf.id)
      const element = resolveCell(leaf.id)
      const syncViewportRect = element?.syncViewportRect
      if (typeof syncViewportRect !== 'function') {
        missingCellIds.push(leaf.id)
        continue
      }

      try {
        if (syncViewportRect.call(element) === false) {
          missingCellIds.push(leaf.id)
          continue
        }
        syncedCellIds.push(leaf.id)
      } catch {
        failedCellIds.push(leaf.id)
      }
    }
  }

  return {
    attemptedCellIds,
    syncedCellIds,
    missingCellIds,
    failedCellIds,
  }
}
