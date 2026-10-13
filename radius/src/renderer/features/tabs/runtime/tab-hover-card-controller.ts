import type {
  TabHoverCardButtonAction,
  TabHoverCardPlacement,
  TabHoverCardPreviewItem,
  TabHoverPreviewPane,
} from '@shared/tab-hover-card/contracts'

export type TabHoverCardAnchorOffsetY = number | 'anchor-height'

export type TabHoverCardShowAnchorRect = {
  x: number
  y: number
  width: number
  height: number
}

export type TabHoverCardActionAnchorRect = TabHoverCardShowAnchorRect

export interface TabHoverCardActionEvent {
  action: TabHoverCardButtonAction
  anchorRect: TabHoverCardActionAnchorRect
  anchorCoordinateSpace: 'view' | 'screen'
  buttonId: string
  splitMenuPlacement: 'below' | 'left'
  tabId: number
}

export interface TabHoverCardPayload {
  tabId: number
  title: string
  url: string
  displayHost?: string | null
  favicon?: string | null
  previewDataUri?: string | null
  /** Called only after hover dwell; must not activate or navigate the tab. */
  resolvePreviewImage?: () => Promise<string | null>
  previewPanes?: TabHoverPreviewPane[] | null
  resolvePreviewPanes?: () => Promise<TabHoverPreviewPane[] | null>
  items?: TabHoverCardPreviewItem[]
  pinned?: boolean
  showBookmarkAction?: boolean
  bookmarkFilled?: boolean
  resolveBookmarkFilled?: () => boolean | Promise<boolean>
  onActionButton?: (event: TabHoverCardActionEvent) => void
  /**
   * Optional anchor point inside `anchorElement` for view-local placement.
   * Sidebar placement uses the element's full screen rect so the native card
   * tracks the actual rendered tab geometry.
   */
  anchorOrigin?: 'bottom-right' | 'element'
  /** Extra horizontal offset in DOM/screen pixels. */
  anchorOffsetX?: number
  /**
   * Extra vertical offset in DOM/screen pixels. Pinned sidebar tabs use
   * `anchor-height` so the right-side native card starts below the tab tile
   * instead of top-aligning with it.
   */
  anchorOffsetY?: TabHoverCardAnchorOffsetY
  /**
   * Optional placement hint forwarded to the native bridge.
   */
  placement?: TabHoverCardPlacement
  /** Explicit native presenter target; omitted by legacy/horizontal tabs. */
  presentationTarget?: 'native-shell-sidebar'
}

export interface TabHoverCardController {
  requestShow: (anchorElement: HTMLElement, payload: TabHoverCardPayload) => void
  requestShowAtRect: (
    anchorRect: TabHoverCardShowAnchorRect,
    payload: TabHoverCardPayload,
  ) => void
  hide: (options?: { resetDelay?: boolean }) => void
  scheduleHide: () => void
}
