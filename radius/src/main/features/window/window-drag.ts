// IPC entry point for the renderer's "drag the window from chrome"
// gesture. The renderer detects a `pointerdown` + movement past a small
// threshold on a chrome surface (URL bar, top-bar empty space) and
// invokes this channel synchronously while the original mouse-down is
// still the active NSEvent. The main process resolves the sender's
// BrowserWindow and forwards its native handle to the macOS bridge,
// which calls `[NSWindow performWindowDragWithEvent:]` so AppKit owns
// the rest of the gesture.
//
// On non-macOS platforms the bridge reports `isAvailable: false` and
// every call returns `false`. The CSS `-webkit-app-region: drag`
// fallback in `browser-shell.css` keeps empty-space dragging working
// on those platforms.

import { BrowserWindow, ipcMain } from 'electron'
import { activeProfileSpaceWindow, profileSpaceHost } from '@main/features/profiles/window-manager/profile-space-presentation'

import { getNativeWindowDragBridge } from '@main/features/window/native-window-drag-bridge'
import { getNativeBrowserShellPageWindowDragRect } from '@main/features/native-shell/native-browser-shell'
import {
  WINDOW_DRAG_BEGIN_CHANNEL,
  type WindowDragBeginRequest,
} from '@shared/window/contracts'

// Page gestures use a stricter path than trusted browser chrome: only the
// active, unsplit native viewport supplies the bounds, and the native bridge
// must still own the real, unreleased mouse press inside those bounds.
export function registerWindowDragHandlers(): void {
  const bridge = getNativeWindowDragBridge()

  ipcMain.handle(
    WINDOW_DRAG_BEGIN_CHANNEL,
    (event, request: WindowDragBeginRequest): boolean => {
      if (!bridge.isAvailable()) return false
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      if (!sourceWindow || sourceWindow.isDestroyed()) return false
      if (activeProfileSpaceWindow(sourceWindow) !== sourceWindow) return false
      const host = profileSpaceHost(sourceWindow)
      if (request?.pageWebContentsId !== undefined) {
        if (!Number.isSafeInteger(request.pageWebContentsId) || request.pageWebContentsId <= 0) return false
        const rect = getNativeBrowserShellPageWindowDragRect(event.sender, request.pageWebContentsId)
        return rect !== null && bridge.beginPageWindowDrag(host.getNativeWindowHandle(), rect)
      }
      const screenX = Number(request?.screenX)
      const screenY = Number(request?.screenY)
      if (!Number.isFinite(screenX) || !Number.isFinite(screenY)) return false
      return bridge.beginWindowDrag(
        host.getNativeWindowHandle(),
        screenX,
        screenY,
      )
    },
  )
}
