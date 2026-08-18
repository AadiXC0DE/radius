import type { SidebarDragPreviewProjection } from './sidebar-drag-model.ts'
import { sidebarPreviewTransitionKey } from './sidebar-drag-preview-log.ts'

export type SidebarPendingGroupDropProjection = SidebarDragPreviewProjection & {
  requiresStructuralProjection?: boolean
  targetRect?: { x: number; y: number; width: number; height: number } | null
}

export function resolveSidebarPendingDropRequiresStructuralProjection(input: {
  previousPendingGroupDrop: SidebarPendingGroupDropProjection | null
  sourceGroupId: string | null
  targetGroupId: string | null
}): boolean {
  const sourceGroupId = input.sourceGroupId ?? null
  return (
    input.previousPendingGroupDrop?.requiresStructuralProjection === true ||
    (input.previousPendingGroupDrop !== null &&
      (input.previousPendingGroupDrop.targetGroupId ?? null) !== sourceGroupId) ||
    (input.targetGroupId ?? null) !== sourceGroupId
  )
}

export function shouldUseTransformOnlySidebarPendingDrop(input: {
  pendingDraggedEntryInNormalLayout: boolean
  pendingDropTargetsNormalArea: boolean
  pendingGroupDrop: SidebarPendingGroupDropProjection | null
}): boolean {
  const pendingGroupDrop = input.pendingGroupDrop
  return Boolean(
    pendingGroupDrop &&
    input.pendingDropTargetsNormalArea &&
    input.pendingDraggedEntryInNormalLayout &&
    pendingGroupDrop.requiresStructuralProjection !== true &&
    (pendingGroupDrop.sourceGroupId ?? null) === (pendingGroupDrop.targetGroupId ?? null),
  )
}

export function resolveSidebarPendingGroupDropVisualGroupId(
  pendingGroupDrop: SidebarPendingGroupDropProjection | null,
): string | null {
  if (!pendingGroupDrop) return null
  const previewState = pendingGroupDrop.previewState
  if (previewState) {
    if (previewState.kind === 'outside') return null
    if (
      previewState.kind === 'exitingGroup' &&
      previewState.sourceGroupId !== null &&
      previewState.sourceGroupId === previewState.targetGroupId
    ) {
      return null
    }
    return previewState.targetGroupId
  }
  return pendingGroupDrop.targetGroupId
}

export function resolveSidebarPendingGroupDropSuppressedGroupId(
  pendingGroupDrop: SidebarPendingGroupDropProjection | null,
): string | null {
  const sourceGroupId = pendingGroupDrop?.sourceGroupId ?? null
  if (!sourceGroupId) return null
  return resolveSidebarPendingGroupDropVisualGroupId(pendingGroupDrop) === sourceGroupId
    ? null
    : sourceGroupId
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
    (current?.requiresStructuralProjection ?? false) === (next?.requiresStructuralProjection ?? false) &&
    sidebarPreviewTransitionKey(current) === sidebarPreviewTransitionKey(next)
  )
}
