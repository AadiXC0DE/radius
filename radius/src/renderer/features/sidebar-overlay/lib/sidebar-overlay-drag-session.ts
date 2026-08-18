/**
 * Drag-session bookkeeping for the sidebar overlay tear-out bridge.
 *
 * The native overlay drives the drag in 8 phases (prime, drag-begin,
 * drag-update, drag-lift, drag-return, drag-end, drag-cancel,
 * drag-reorder) and the React side has to coordinate three separate
 * concerns:
 *
 *   1. Track the in-flight tear-out preview session id so subsequent
 *      `drag-update`, `drag-lift`, and `drag-end` events can route to
 *      it.
 *   2. Buffer events that arrive before `beginTabTearOutPreview`
 *      resolves the preview session id (the native side can fire
 *      `drag-update` / `drag-lift` / `drag-end` synchronously after
 *      `drag-begin-preview` and beat the awaited response).
 *   3. Reset everything on `drag-cancel` or after `drag-end` finishes.
 *
 * Encapsulating this state into a small object (rather than 5 sibling
 * `useRef`s in the component) makes the lifecycle testable and forces
 * the call sites to use named operations instead of touching refs by
 * hand.
 */

export type OverlayDragPhase = 'pressed' | 'reordering' | 'lifting'

export interface OverlayPointer {
  x: number
  y: number
}

export interface OverlayTabRect {
  x: number
  y: number
  width: number
  height: number
}

export interface PendingDragUpdate {
  phase: 'reordering' | 'lifting'
  pointer: OverlayPointer
  tabRect?: OverlayTabRect | null
}

export interface PendingDragEnd {
  tabId: number
  phase?: OverlayDragPhase | null
  releasedOutside?: boolean | null
}

export interface SidebarOverlayDragSession {
  /** The preview session id once `beginTabTearOutPreview` resolves, otherwise null. */
  getPreviewSessionId: () => string | null
  /** The tab id currently being dragged (null between drags). */
  getTabId: () => number | null
  /** Whether a `drag-lift` arrived before the preview session id was known. */
  hasPendingLift: () => boolean
  /** A buffered `drag-update`, if any. */
  takePendingUpdate: () => PendingDragUpdate | null
  /** A buffered `drag-end`, if any. */
  takePendingEnd: () => PendingDragEnd | null

  /** Start a drag for the given tab. Clears any prior session state. */
  prime: (tabId: number) => void
  /** Record the resolved preview session id. */
  setPreviewSessionId: (id: string | null) => void
  /** Mark a pending `drag-lift` (deferred until preview-session-id arrives). */
  recordPendingLift: () => void
  /** Buffer a `drag-update` until preview-session-id is known. */
  recordPendingUpdate: (update: PendingDragUpdate) => void
  /** Buffer a `drag-end` until preview-session-id is known. */
  recordPendingEnd: (end: PendingDragEnd) => void
  /** Reset all state (used by `drag-cancel` and after `drag-end`). */
  reset: () => void
}

export function createSidebarOverlayDragSession(): SidebarOverlayDragSession {
  let previewSessionId: string | null = null
  let tabId: number | null = null
  let pendingLift = false
  let pendingUpdate: PendingDragUpdate | null = null
  let pendingEnd: PendingDragEnd | null = null

  const reset = () => {
    previewSessionId = null
    tabId = null
    pendingLift = false
    pendingUpdate = null
    pendingEnd = null
  }

  return {
    getPreviewSessionId: () => previewSessionId,
    getTabId: () => tabId,
    hasPendingLift: () => pendingLift,
    takePendingUpdate: () => {
      const next = pendingUpdate
      pendingUpdate = null
      return next
    },
    takePendingEnd: () => {
      const next = pendingEnd
      pendingEnd = null
      return next
    },
    prime: (nextTabId) => {
      reset()
      tabId = nextTabId
    },
    setPreviewSessionId: (id) => {
      previewSessionId = id
    },
    recordPendingLift: () => {
      pendingLift = true
    },
    recordPendingUpdate: (update) => {
      pendingUpdate = update
    },
    recordPendingEnd: (end) => {
      pendingEnd = end
    },
    reset,
  }
}
