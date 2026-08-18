export const SIDEBAR_DRAG_DEBUG_MARKER_CHANNEL = 'browser-shell:sidebar-drag-debug-marker'

export type SidebarDragDebugMarkerEvent = {
  mainReceivedMonotonicNs: string
  mainReceivedWallUnixMs: number
  source: 'global-shortcut'
}
