import type { NativeBrowserShellBrowserTabViewport } from '@shared/native-shell/viewport-geometry-controller'

interface FocusWebContents {
  readonly id?: number
  isDestroyed(): boolean
  on(event: 'focus' | 'destroyed', listener: () => void): unknown
  removeListener(event: 'focus' | 'destroyed', listener: () => void): unknown
}

export interface NativeViewportFocusTab {
  id: number
  webContentsHandleId?: number
  webContents?: FocusWebContents | null
  focused?: boolean
  browserSurfaceHosted?: boolean
}

export interface NativeViewportFocusTarget {
  isDestroyed(): boolean
  getBrowserTabs(): readonly NativeViewportFocusTab[]
  setBrowserTabHighlighted(tabId: number, highlighted: boolean): NativeViewportFocusTab | null
  setBrowserTabViewports(viewports: NativeBrowserShellBrowserTabViewport[]): boolean
}

interface FocusSubscription {
  tabId: number
  webContents: FocusWebContents
  dispose(): void
}

/**
 * Input adapter for BrowserWindow-owned viewports, which have no DOM
 * contentview/guest-focus listener. Translate native page focus into a native
 * activation synchronously, before a following main-process Cmd+W. The map is
 * only a set of visible input subscriptions, never a second selection model.
 */
export class NativeBrowserShellViewportFocusController {
  private readonly subscriptions = new Map<number, FocusSubscription>()
  private visibleHandleIds: Set<number> | null = null
  private applyingViewports = false
  private activating = false

  constructor(
    private readonly target: NativeViewportFocusTarget,
    private readonly reportFailure: (error: unknown) => void,
  ) {}

  setViewports(viewports: readonly NativeBrowserShellBrowserTabViewport[]): boolean {
    this.applyingViewports = true
    try {
      // Ignore incidental focus while native views attach/reorder. Only focus
      // in the successfully hosted, visible pane set may activate a tab.
      const applied = this.target.setBrowserTabViewports([...viewports])
      if (!applied) {
        this.release()
        return false
      }
      const visible = new Set(viewports.filter((viewport) => viewport.visible)
        .map((viewport) => viewport.webContentsHandleId))
      // Resizing publishes geometry every frame. Subscription membership does
      // not change with bounds; do not serialize the whole native tab list on
      // that hot path.
      if (this.visibleHandleIds?.size === visible.size
        && [...visible].every((id) => this.visibleHandleIds?.has(id))) return true
      const tabs = visible.size > 1 ? this.target.getBrowserTabs() : []
      const eligible = new Map(tabs.flatMap((tab) => {
        const handleId = tab.webContentsHandleId
        return typeof handleId === 'number' && visible.has(handleId)
          && Number.isSafeInteger(tab.id) && tab.id > 0
          && tab.browserSurfaceHosted !== true && tab.webContents
          && !tab.webContents.isDestroyed()
          ? [[handleId, tab] as const] : []
      }))
      for (const [handleId, subscription] of this.subscriptions) {
        const tab = eligible.get(handleId)
        if (tab?.id !== subscription.tabId || tab?.webContents !== subscription.webContents) {
          subscription.dispose()
          this.subscriptions.delete(handleId)
          this.visibleHandleIds = null
        }
      }
      for (const [handleId, tab] of eligible) {
        if (this.subscriptions.has(handleId)) continue
        const webContents = tab.webContents
        if (!webContents) continue
        const onFocus = () => this.focus(handleId, subscription)
        const onDestroyed = () => {
          if (this.subscriptions.get(handleId) !== subscription) return
          subscription.dispose()
          this.subscriptions.delete(handleId)
          this.visibleHandleIds = null
        }
        const subscription: FocusSubscription = {
          tabId: tab.id, webContents,
          dispose: () => {
            webContents.removeListener('focus', onFocus)
            webContents.removeListener('destroyed', onDestroyed)
          },
        }
        this.subscriptions.set(handleId, subscription)
        webContents.on('focus', onFocus)
        webContents.on('destroyed', onDestroyed)
      }
      this.visibleHandleIds = visible
      return true
    } catch (error) {
      this.release()
      throw error
    } finally {
      this.applyingViewports = false
    }
  }

  release(): void {
    for (const subscription of this.subscriptions.values()) subscription.dispose()
    this.subscriptions.clear()
    this.visibleHandleIds = null
  }

  private focus(handleId: number, subscription: FocusSubscription): void {
    if (this.applyingViewports || this.activating || this.target.isDestroyed()
      || this.subscriptions.get(handleId) !== subscription
      || subscription.webContents.isDestroyed()) return
    try {
      const tabs = this.target.getBrowserTabs()
      const tab = tabs.find((candidate) => candidate.webContentsHandleId === handleId)
      if (tab?.id !== subscription.tabId || tab.webContents !== subscription.webContents
        || tab.browserSurfaceHosted === true) {
        subscription.dispose()
        this.subscriptions.delete(handleId)
        this.visibleHandleIds = null
        return
      }
      if (tab.focused === true) return
      const active = tabs.filter((candidate) => candidate.focused === true)
      // A delayed focus from an old/hidden slot must not reactivate it after
      // a tab switch. Both the current native active tab and the event source
      // must still belong to this visible pane set.
      const activeHandleId = active[0]?.webContentsHandleId
      if (active.length !== 1 || activeHandleId === undefined
        || !this.subscriptions.has(activeHandleId)) return
      this.activating = true
      // BrowserWindow commands use browser-tab identity, NOT the holder ID.
      const accepted = this.target.setBrowserTabHighlighted(tab.id, true)
      if (accepted?.id !== tab.id || accepted.focused !== true) {
        throw new Error(`Native split-pane activation was rejected for tab ${tab.id}.`)
      }
    } catch (error) {
      this.reportFailure(error)
    } finally {
      this.activating = false
    }
  }
}
