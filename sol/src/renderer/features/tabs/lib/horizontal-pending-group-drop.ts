import type { HorizontalSourceGroupPlaceholderSide } from './horizontal-layout-model'

export const HORIZONTAL_GROUP_PREVIEW_DEBOUNCE_MS = 45

export type HorizontalGroupPreviewCandidate = {
  since: number
  sourceGroupId: string | null
  sourceGroupPlaceholderSide: HorizontalSourceGroupPlaceholderSide | null
  targetGroupId: string | null
}

export type HorizontalPendingGroupDropProjection = {
  sourceGroupId: string | null
  sourceGroupPlaceholderSide: HorizontalSourceGroupPlaceholderSide | null
  tabId: number
  targetGroupId: string | null
  targetGroupTabIndex: number | null
}

export function isSameHorizontalPendingGroupDrop(
  current: HorizontalPendingGroupDropProjection | null,
  next: HorizontalPendingGroupDropProjection | null,
): boolean {
  return (
    current?.tabId === next?.tabId &&
    current?.sourceGroupId === next?.sourceGroupId &&
    current?.sourceGroupPlaceholderSide === next?.sourceGroupPlaceholderSide &&
    current?.targetGroupId === next?.targetGroupId &&
    current?.targetGroupTabIndex === next?.targetGroupTabIndex
  )
}
