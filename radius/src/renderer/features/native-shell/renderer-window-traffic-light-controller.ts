import type { RendererNativeBrowserShellModeSnapshot } from './native-browser-shell-mode'
import type { RendererSidebarPresentationSnapshot } from './renderer-sidebar-presentation-store'
import type { RendererWindowContextSnapshot } from './renderer-window-context-store'
import type { RendererTabLayoutPreferenceSnapshot } from '@renderer/features/tabs/state/renderer-tab-layout-preference-store'

interface ReadableStore<T> {
  getSnapshot: () => T
  subscribe: (listener: () => void) => () => void
}

export interface RendererWindowTrafficLightHost {
  setVisible: (visible: boolean) => Promise<boolean>
  onResize?: (listener: () => void) => () => void
  reportError?: (error: unknown) => void
}

/**
 * Keeps Electron's legacy traffic lights coherent while React fallback chrome
 * is active. AppKit owns them in native mode, so this controller deliberately
 * releases presentation authority whenever the native shell is selected.
 */
export class RendererWindowTrafficLightController {
  private lastOnRight = false
  private lastVisible: boolean | null = null
  private readonly unsubscribers: Array<() => void>

  constructor(
    private readonly host: RendererWindowTrafficLightHost,
    private readonly windowContext: ReadableStore<RendererWindowContextSnapshot>,
    private readonly mode: ReadableStore<RendererNativeBrowserShellModeSnapshot>,
    private readonly sidebar: ReadableStore<RendererSidebarPresentationSnapshot>,
    private readonly tabLayout: ReadableStore<RendererTabLayoutPreferenceSnapshot>,
  ) {
    this.unsubscribers = [windowContext, mode, sidebar, tabLayout].map((store) => (
      store.subscribe(this.reconcile)
    ))
    if (host.onResize) this.unsubscribers.push(host.onResize(() => {
      if (this.lastOnRight) this.reconcile(true)
    }))
    this.reconcile()
  }

  dispose(): void {
    for (const unsubscribe of this.unsubscribers) unsubscribe()
  }

  private readonly reconcile = (resized = false): void => {
    if (this.mode.getSnapshot().mode === 'native') {
      this.lastOnRight = false
      this.lastVisible = null
      return
    }
    const context = this.windowContext.getSnapshot().context
    const isPwaWindow = context.mode === 'pwa'
    const isStandaloneWindow = context.mode !== 'browser'
    const { layout, sidebarOnRight } = this.tabLayout.getSnapshot()
    const sidebarCollapsed = this.sidebar.getSnapshot().collapsed
    const visible = !(
      isPwaWindow
      || (!isStandaloneWindow && layout === 'sidebar' && sidebarCollapsed)
    )
    const onRight = !isStandaloneWindow && layout === 'sidebar' && sidebarOnRight
    if (!resized && visible === this.lastVisible && onRight === this.lastOnRight) return
    this.lastOnRight = onRight
    this.lastVisible = visible
    void this.host.setVisible(visible).catch((error) => {
      this.host.reportError?.(error)
    })
  }
}
