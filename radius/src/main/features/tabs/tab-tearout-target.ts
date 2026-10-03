import type {
  ScreenPoint,
  TabsOrientation,
  TearOutTargetBarLayoutRequest,
} from '@shared/tabs/tab-tearout'

export type TearOutTargetLayoutHit = {
  insertionIndex: number
  tabInsertionIndex: number
  slotSizePx: number
  orientation: TabsOrientation
}

export function tabInsertionIndexForTearOutTarget(
  layout: TearOutTargetBarLayoutRequest,
  entryInsertionIndex: number,
): number {
  const slots = layout.slots
  const clamped = Math.max(0, Math.min(slots.length, entryInsertionIndex))
  let tabIndex = 0
  for (let index = 0; index < clamped; index += 1) {
    tabIndex += Math.max(1, slots[index].tabIds?.length ?? 1)
  }
  if (entryInsertionIndex > slots.length) {
    tabIndex += entryInsertionIndex - slots.length
  }
  return tabIndex
}

export function hitTestTearOutTargetLayout(
  layout: TearOutTargetBarLayoutRequest,
  pointer: ScreenPoint,
): TearOutTargetLayoutHit | null {
  const rect = layout.tabBarRect
  if (
    pointer.x < rect.x
    || pointer.x > rect.x + rect.width
    || pointer.y < rect.y
    || pointer.y > rect.y + rect.height
  ) return null

  const orientation: TabsOrientation = layout.orientation ?? 'horizontal'
  let insertionIndex = 0
  let sizeAccumulator = 0
  for (let index = 0; index < layout.slots.length; index += 1) {
    const slot = layout.slots[index]
    const size = orientation === 'vertical' ? slot.rect.height : slot.rect.width
    const midpoint = orientation === 'vertical'
      ? slot.rect.y + slot.rect.height / 2
      : slot.rect.x + slot.rect.width / 2
    sizeAccumulator += size
    if ((orientation === 'vertical' ? pointer.y : pointer.x) > midpoint) {
      insertionIndex = index + 1
    }
  }

  const slotSizePx = layout.slots.length > 0
    ? Math.max(1, Math.round(sizeAccumulator / layout.slots.length))
    : Math.max(
        1,
        Math.round(orientation === 'vertical' ? rect.width * 2 : rect.height * 2),
      )
  return {
    insertionIndex,
    tabInsertionIndex: tabInsertionIndexForTearOutTarget(layout, insertionIndex),
    slotSizePx,
    orientation,
  }
}
