import {
  getWindowNativeBrowserShellApplicationController,
  type NativeBrowserShellApplicationController,
} from './native-browser-shell-application-controller'
import {
  rendererNativeBrowserShellModeStore,
  type RendererNativeBrowserShellModeStore,
} from './native-browser-shell-mode'
import {
  rendererNativeBrowserShellTabsBridgeStore,
  type NativeBrowserShellTabsBridgeStore,
} from './native-browser-shell-tabs-bridge'
import {
  rendererNativePageZoomShortcutService,
  type RendererNativePageZoomShortcutService,
} from '@renderer/features/navigation/services/renderer-native-page-zoom-shortcut-service'
import {
  rendererNativeBrowserShortcutService,
  type RendererNativeBrowserShortcutService,
} from '@renderer/lib/shortcuts/renderer-native-browser-shortcut-service'
import {
  rendererNativeTabShortcutService,
  type RendererNativeTabShortcutService,
} from '@renderer/lib/shortcuts/renderer-native-tab-shortcut-service'
import {
  rendererNativeProductShortcutService,
  type RendererNativeProductShortcutService,
} from '@renderer/lib/shortcuts/renderer-native-product-shortcut-service'

/**
 * Renderer-window lifecycle coordinator for native-shell source availability.
 *
 * It observes the non-React tab-source bridge directly and reconciles that
 * source with the renderer-window mode/failure store. React no longer
 * subscribes to source identity or owns controller start/stop transitions.
 */
export class NativeBrowserShellApplicationBootstrap {
  private readonly unsubscribeBridge: () => void
  private readonly unsubscribeMode: () => void

  constructor(
    private readonly bridge: NativeBrowserShellTabsBridgeStore,
    private readonly mode: Pick<
      RendererNativeBrowserShellModeStore,
      'getSnapshot' | 'reportUnavailable' | 'subscribe'
    >,
    private readonly application: Pick<NativeBrowserShellApplicationController, 'stop' | 'update'>,
    private readonly pageZoomShortcuts: Pick<
      RendererNativePageZoomShortcutService,
      'stop' | 'update'
    >,
    private readonly browserShortcuts: Pick<
      RendererNativeBrowserShortcutService,
      'stop' | 'update'
    >,
    private readonly tabShortcuts: Pick<
      RendererNativeTabShortcutService,
      'stop' | 'update'
    >,
    private readonly productShortcuts: Pick<
      RendererNativeProductShortcutService,
      'stop' | 'update'
    >,
  ) {
    this.unsubscribeBridge = bridge.subscribe(this.reconcile)
    this.unsubscribeMode = mode.subscribe(this.reconcile)
    this.reconcile()
  }

  dispose(): void {
    this.unsubscribeBridge()
    this.unsubscribeMode()
    this.browserShortcuts.stop()
    this.tabShortcuts.stop()
    this.productShortcuts.stop()
    this.pageZoomShortcuts.stop()
    this.application.stop()
  }

  private readonly reconcile = (): void => {
    const source = this.bridge.getSnapshot()?.source
    const mode = this.mode.getSnapshot()
    if (!source || mode.mode !== 'native') {
      this.browserShortcuts.stop()
      this.tabShortcuts.stop()
      this.productShortcuts.stop()
      this.pageZoomShortcuts.stop()
      this.application.stop()
      return
    }
    this.application.update({
      nativeSplitControlEnabled: mode.nativeSplitControlEnabled,
      onUnavailable: this.mode.reportUnavailable,
      tabsSource: source,
    })
    this.browserShortcuts.update(source)
    this.tabShortcuts.update(source)
    this.productShortcuts.update(source)
    this.pageZoomShortcuts.update(source)
  }
}

let windowNativeBrowserShellApplicationBootstrap:
  NativeBrowserShellApplicationBootstrap | null = null

export function getWindowNativeBrowserShellApplicationBootstrap():
NativeBrowserShellApplicationBootstrap {
  if (!windowNativeBrowserShellApplicationBootstrap) {
    windowNativeBrowserShellApplicationBootstrap = new NativeBrowserShellApplicationBootstrap(
      rendererNativeBrowserShellTabsBridgeStore,
      rendererNativeBrowserShellModeStore,
      getWindowNativeBrowserShellApplicationController(),
      rendererNativePageZoomShortcutService,
      rendererNativeBrowserShortcutService,
      rendererNativeTabShortcutService,
      rendererNativeProductShortcutService,
    )
  }
  return windowNativeBrowserShellApplicationBootstrap
}
