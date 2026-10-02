import type { BrowserSurfacePromptContext } from '../../browser-surfaces/browser-surface-prompt-router'
import { rendererNativeBrowserShellModeStore } from '../../native-shell/native-browser-shell-mode'

/** Compatibility for non-AppKit windows only. AppKit-owned viewports never read hidden DOM. */
export function legacyJavaScriptDialogContext(webContentsId: number): BrowserSurfacePromptContext {
  if (rendererNativeBrowserShellModeStore.getSnapshot().mode === 'native') return {}
  const read = () => {
    const view = Array.from(document.querySelectorAll<ContentViewElement>('contentview')).find((candidate) =>
      candidate.getBoundWebContentsId?.() === webContentsId || candidate.webContents?.id === webContentsId)
    const rect = view?.getBoundingClientRect()
    const pageViewportBounds = rect && [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)
      && rect.width > 0 && rect.height > 0
      ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : undefined
    const visible = Boolean(pageViewportBounds && view?.isConnected && (
      typeof view.checkVisibility === 'function'
        ? view.checkVisibility({ checkOpacity: false, checkVisibilityCSS: true })
        : view.getClientRects().length > 0 && window.getComputedStyle(view).visibility !== 'hidden'))
    return { pageViewportBounds, visible,
      keyboardActive: visible && window.webContents?.tabStripStore.getSnapshot().activeTabId === webContentsId }
  }
  return {
    ...read(),
    trackJavaScriptDialogViewport: (dialogId) => {
      let active = true
      let frame = 0
      let previous = ''
      const update = () => {
        if (!active || rendererNativeBrowserShellModeStore.getSnapshot().mode === 'native') return
        const state = read()
        const signature = JSON.stringify(state)
        if (signature !== previous) {
          previous = signature
          window.browserShell.updateJavaScriptDialogBounds({ dialogId, ...state })
        }
        frame = window.requestAnimationFrame(update)
      }
      frame = window.requestAnimationFrame(update)
      return () => { active = false; window.cancelAnimationFrame(frame) }
    },
  }
}
