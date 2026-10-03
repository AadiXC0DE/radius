import type { NativeBrowserShellBrowserTabViewport } from '@shared/native-shell/viewport-geometry-controller'

interface Page {
  id?: number
  isDestroyed(): boolean
}

interface Target {
  getBrowserTabs(): readonly {
    webContentsHandleId?: number
    webContents?: Page | null
    browserSurfaceHosted?: boolean
  }[]
}

interface Events {
  hasListeners(): boolean
  emit(event: { webContentsId: number; width: number; height: number }): unknown
}

/** Translate successful native layout into agent pane sizes, not DOM geometry. */
export class NativeBrowserShellPaneResizeController {
  private readonly pages = new Map<number, { page: Page; width: number; height: number }>()

  constructor(private readonly target: Target, private readonly events: Events) {}

  publish(viewports: readonly NativeBrowserShellBrowserTabViewport[]): void {
    if (!this.events.hasListeners()) {
      this.pages.clear()
      return
    }
    const visible = viewports.filter((viewport) => viewport.visible)
    const handles = new Set(visible.map((viewport) => viewport.webContentsHandleId))
    for (const [handle, record] of this.pages) {
      if (!handles.has(handle) || record.page.isDestroyed()) this.pages.delete(handle)
    }
    // Resolve actual WebContents identity only on membership changes. Ordinary
    // resize frames must not serialize the complete browser-tab model again.
    if (visible.some((viewport) => !this.pages.has(viewport.webContentsHandleId))) {
      for (const tab of this.target.getBrowserTabs()) {
        const handle = tab.webContentsHandleId
        const page = tab.webContents
        if (handle === undefined || !handles.has(handle) || this.pages.has(handle)
          || !page || page.isDestroyed() || tab.browserSurfaceHosted) continue
        this.pages.set(handle, { page, width: 0, height: 0 })
      }
    }
    for (const viewport of visible) {
      const record = this.pages.get(viewport.webContentsHandleId)
      const width = Math.round(viewport.bounds.width)
      const height = Math.round(viewport.bounds.height)
      if (!record || !Number.isFinite(width) || !Number.isFinite(height)
        || width <= 0 || height <= 0 || (record.width === width && record.height === height)) continue
      const id = record.page.id
      if (id === undefined || !Number.isSafeInteger(id) || id <= 0) continue
      record.width = width
      record.height = height
      this.events.emit({ webContentsId: id, width, height })
    }
  }
}
