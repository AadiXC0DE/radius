// IPC channel for handing a press-and-drag off to AppKit's native
// window drag (see radius/native/macos-window-drag). The renderer invokes
// this from `pointerdown` once a small movement threshold is crossed;
// the main process resolves the sender's BrowserWindow and forwards to
// the native bridge, which synthesizes a left-mouse-down NSEvent at
// the supplied screen position and calls
// `[NSWindow performWindowDragWithEvent:]`. AppKit owns the rest of
// the gesture from there.
//
// `screenX` / `screenY` follow the DOM convention (top-left origin,
// pixels) — the same shape as `MouseEvent.screenX` / `screenY`. The
// native bridge converts to AppKit's bottom-left coordinate space.
export const WINDOW_DRAG_BEGIN_CHANNEL = 'browser-shell:window-drag:begin'
export const PAGE_WINDOW_DRAG_CHANNEL = 'browser-shell:page-window-drag'
export const PAGE_WINDOW_DRAG_TOP_HEIGHT = 32
export const PAGE_WINDOW_DRAG_THRESHOLD = 6

export interface WindowDragBeginRequest {
  screenX: number
  screenY: number
  /** Assigned by the host's bound WebContents listener, never by the page. */
  pageWebContentsId?: number
}
