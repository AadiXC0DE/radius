import type { SidebarDragPreviewProjection } from './sidebar-drag-model'

type SidebarPreviewTransitionDrop = (SidebarDragPreviewProjection & {
  targetRect?: { x: number; y: number; width: number; height: number } | null
}) | null

export function sidebarPreviewTransitionKey(drop: SidebarPreviewTransitionDrop): string {
  if (!drop) return 'none'
  const previewState = drop.previewState
  if (!previewState) return `${drop.targetGroupId ?? 'none'}:${drop.targetGroupTabIndex ?? 'none'}@${drop.targetOrderIndex}`
  if (previewState.kind === 'insideGroup') {
    return `${previewState.targetGroupId}:${previewState.targetGroupTabIndex}@${previewState.targetOrderIndex}`
  }
  if (previewState.kind === 'exitingGroup') {
    return `exiting:${previewState.targetGroupId}@${previewState.targetOrderIndex}`
  }
  return `outside@${previewState.targetOrderIndex}`
}

export function logSidebarPreviewTransition(
  current: SidebarPreviewTransitionDrop,
  next: SidebarPreviewTransitionDrop,
) {
  if (typeof window === 'undefined') return
  const shouldLog =
    window.localStorage.getItem('browser-shell:sidebar-drag-log') === '1' ||
    window.localStorage.getItem('browser-shell:sidebar-motion-trace') === '1'
  if (!shouldLog) return
  console.debug('[browser-shell] sidebar drag preview transition', {
    current: current?.previewState ?? null,
    currentKey: sidebarPreviewTransitionKey(current),
    next: next?.previewState ?? null,
    nextKey: sidebarPreviewTransitionKey(next),
  })
}
