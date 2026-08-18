export const SIDEBAR_OVERLAY_SHOW_CHANNEL = 'browser-shell:sidebar-overlay:show'
export const SIDEBAR_OVERLAY_HIDE_CHANNEL = 'browser-shell:sidebar-overlay:hide'
export const SIDEBAR_OVERLAY_INTENT_EVENT = 'browser-shell:sidebar-overlay:intent'

export interface SidebarOverlayTabEntry {
  tabId: number
  title: string
  url: string
  faviconDataUri?: string | null
  active?: boolean
  split?: boolean
  leaves?: Array<{
    cellId?: string | null
    tabId: number
    title: string
    url: string
    faviconDataUri?: string | null
    active?: boolean
  }>
}

export interface SidebarOverlayShowRequest {
  promptId: string
  tabs: SidebarOverlayTabEntry[]
  activeTabId: number | null
  profileName?: string | null
  openTabSearch?: boolean
  width?: number
}

export interface SidebarOverlayIntentEvent {
  promptId: string
  action:
    | 'select'
    | 'dismiss'
    | 'new-tab'
    | 'close-tab'
    | 'profile-menu'
    | 'tab-search'
    | 'drag-prime'
    | 'drag-begin-preview'
    | 'drag-update'
    | 'drag-reorder'
    | 'drag-lift'
    | 'drag-return'
    | 'drag-end'
    | 'drag-cancel'
    | 'target-layout'
  tabId: number | null
  screenX?: number | null
  screenY?: number | null
  width?: number | null
  height?: number | null
  phase?: 'pressed' | 'reordering' | 'lifting' | null
  targetIndex?: number | null
  pointer?: { x: number; y: number } | null
  tabRect?: { x: number; y: number; width: number; height: number } | null
  stripRect?: { x: number; y: number; width: number; height: number } | null
  releasedOutside?: boolean | null
  tabBarRect?: { x: number; y: number; width: number; height: number } | null
  slots?: Array<{ tabId: number; rect: { x: number; y: number; width: number; height: number } }> | null
}
