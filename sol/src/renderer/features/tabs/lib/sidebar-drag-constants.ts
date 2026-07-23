import type { SidebarDragPolicy } from '@renderer/features/tabs/lib/sidebar-drag-model'
import { SIDEBAR_LAYOUT_METRICS } from '@renderer/features/tabs/lib/sidebar-layout-model'

/**
 * Drag-session axis thresholds. Mirrors `tabs-bar.tsx`'s constants but
 * with axes swapped because the sidebar's main axis is Y rather than X:
 *  - `TAB_TEAR_OUT_DISTANCE_PX` (12) gates the X-axis "leave the strip"
 *    test — the user must drag the cursor at least 12 px outside the
 *    sidebar's X band before the gesture commits to a tear-out lift.
 *  - `TAB_REORDER_DISTANCE_PX` (6) gates the Y-axis "starting to reorder"
 *    test — vertical motion within the strip's X band that exceeds 6 px
 *    escalates the press to in-strip reordering.
 *  - `PINNED_TAB_REORDER_DISTANCE_PX` (3) gates pinned tile drags on
 *    two-dimensional movement because pinned tabs reorder in a grid, not
 *    a single vertical row.
 */
export const TAB_TEAR_OUT_DISTANCE_PX = 12
export const TAB_REORDER_DISTANCE_PX = 6
export const PINNED_TAB_REORDER_DISTANCE_PX = 3
export const TAB_REORDER_ADVANCE_PX = 6
export const TAB_REORDER_REVERSE_HYSTERESIS_PX = TAB_REORDER_ADVANCE_PX * 2

export const SIDEBAR_TAB_GEOMETRY = SIDEBAR_LAYOUT_METRICS

export const TAB_GROUP_BOTTOM_EXIT_BUFFER_PX = -12
export const TAB_GROUP_BOTTOM_REENTRY_CENTER_INSET_PX =
  -TAB_GROUP_BOTTOM_EXIT_BUFFER_PX + TAB_REORDER_REVERSE_HYSTERESIS_PX
export const TAB_GROUP_DRAGGED_SLOT_BOUNDARY_OFFSET_PX = 10
export const TAB_GROUP_TOP_ENTRY_CENTER_INSET_PX = -18
export const TAB_GROUP_TOP_EXIT_CENTER_INSET_PX = 17
export const TAB_GROUP_TOP_REENTRY_CENTER_INSET_PX =
  TAB_GROUP_TOP_EXIT_CENTER_INSET_PX + TAB_REORDER_REVERSE_HYSTERESIS_PX
export const TAB_GROUP_BOTTOM_ENTRY_CENTER_INSET_PX = -14

export const SIDEBAR_DRAG_POLICY: SidebarDragPolicy = {
  bottomEntryCenterInsetPx: TAB_GROUP_BOTTOM_ENTRY_CENTER_INSET_PX,
  bottomExitCenterOffsetPx: TAB_GROUP_BOTTOM_EXIT_BUFFER_PX,
  bottomReentryCenterInsetPx: TAB_GROUP_BOTTOM_REENTRY_CENTER_INSET_PX,
  topEntryCenterInsetPx: TAB_GROUP_TOP_ENTRY_CENTER_INSET_PX,
  topExitCenterInsetPx: TAB_GROUP_TOP_EXIT_CENTER_INSET_PX,
  topPassThroughExitCenterInsetPx: TAB_GROUP_TOP_EXIT_CENTER_INSET_PX,
  topReentryCenterInsetPx: TAB_GROUP_TOP_REENTRY_CENTER_INSET_PX,
}

export const COLLAPSED_GROUP_DRAG_OPEN_DELAY_MS = 450
