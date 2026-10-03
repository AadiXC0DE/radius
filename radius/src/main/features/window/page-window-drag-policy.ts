import type { NativeBrowserShellGeometry, NativeBrowserShellState } from '@shared/native-shell/contracts'
import { PAGE_WINDOW_DRAG_TOP_HEIGHT } from '@shared/window/contracts'
import { resolveNativeBrowserShellViewportRect } from '../native-shell/native-browser-shell-viewport-geometry'

/** The browser's accepted single-pane geometry, never a page-supplied rect. */
export function resolvePageWindowDragRect(
  state: NativeBrowserShellState,
  geometry: NativeBrowserShellGeometry | null,
  targetId: number,
  zoomFactor: number,
) {
  if (!state.singlePaneLayout.enabled || state.activeTabId !== targetId
    || state.contentFullscreen || state.contentFullscreenWebContentsId !== null
    || !Number.isFinite(zoomFactor) || zoomFactor <= 0) return null
  const viewport = resolveNativeBrowserShellViewportRect(state, geometry, targetId)
  if (!viewport || !Object.values(viewport).every(Number.isFinite)
    || viewport.width <= 0 || viewport.height <= 0) return null
  return { ...viewport, height: Math.min(viewport.height, PAGE_WINDOW_DRAG_TOP_HEIGHT * zoomFactor) }
}
