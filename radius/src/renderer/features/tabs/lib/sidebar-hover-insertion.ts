import type {
  TearOutGroupSnapshot,
  TearOutTargetTabSnapshot,
} from '@shared/tabs/tab-tearout'

const FALLBACK_SLOT_HEIGHT_PX = 34

export type SidebarHoverInsertionState = {
  previewSessionId: string
  insertionIndex: number
  /** Slot height in CSS px. Vertical-strip equivalent of horizontal tab width. */
  slotSizePx: number
  group?: TearOutGroupSnapshot
  mode?: 'gap' | 'ghost'
  tab: TearOutTargetTabSnapshot
}

export function resolveSidebarEffectiveHoverInsertionState(input: {
  hoverInsertionState: SidebarHoverInsertionState | null
  localHoverInsertionState: SidebarHoverInsertionState | null
  suppressHoverInsertion?: boolean
}): SidebarHoverInsertionState | null {
  if (input.suppressHoverInsertion) return null
  return input.localHoverInsertionState ?? input.hoverInsertionState
}

export function getSidebarHoverPhantomSlotHeight(
  hoverInsertionState: SidebarHoverInsertionState | null,
): number {
  if (!hoverInsertionState) return 0
  if (hoverInsertionState.group) return FALLBACK_SLOT_HEIGHT_PX
  return hoverInsertionState.slotSizePx || FALLBACK_SLOT_HEIGHT_PX
}
