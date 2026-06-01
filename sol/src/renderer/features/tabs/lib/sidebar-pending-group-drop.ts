import type { SidebarDragPreviewProjection } from '@renderer/features/tabs/lib/sidebar-drag-model'
import { sidebarPreviewTransitionKey } from '@renderer/features/tabs/lib/sidebar-drag-preview-log'

export type SidebarPendingGroupDropProjection = SidebarDragPreviewProjection & {
  targetRect: { x: number; y: number; width: number; height: number } | null
}

export function isSameSidebarPendingGroupDrop(
  current: SidebarPendingGroupDropProjection | null,
  next: SidebarPendingGroupDropProjection | null,
): boolean {
  return (
    current?.tabId === next?.tabId &&
    current?.sourceGroupId === next?.sourceGroupId &&
    current?.sourceGroupPlaceholderSide === next?.sourceGroupPlaceholderSide &&
    current?.targetGroupTabIndex === next?.targetGroupTabIndex &&
    current?.targetGroupId === next?.targetGroupId &&
    current?.targetOrderIndex === next?.targetOrderIndex &&
    current?.targetRect?.x === next?.targetRect?.x &&
    current?.targetRect?.y === next?.targetRect?.y &&
    current?.targetRect?.width === next?.targetRect?.width &&
    current?.targetRect?.height === next?.targetRect?.height &&
    sidebarPreviewTransitionKey(current) === sidebarPreviewTransitionKey(next)
  )
}
