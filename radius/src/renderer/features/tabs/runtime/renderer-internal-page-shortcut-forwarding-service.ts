import type { NativeBrowserShellTabsSource } from '@renderer/features/native-shell/native-browser-shell-tabs-source'
import {
  fanOutInternalPageMessage,
  type NewtabHostWebContents,
} from '@renderer/features/tabs/internal-pages/newtab-host-bridge-helpers'
import {
  BROWSER_SHORTCUT_UNHANDLED_EVENT,
  type BrowserShortcutUnhandledEventDetail,
} from '@renderer/lib/shortcuts/renderer-browser-shortcut-transport'
import { parseRadiusCoreSurfaceUrl, getRadiusCoreSurfaceAllowedHostChannels } from '@shared/radius-core-surfaces'
import { BROWSER_SHORTCUT_TRIGGER_CHANNEL } from '@shared/shortcuts/contracts'

type InternalPageShortcutSource = Pick<NativeBrowserShellTabsSource, 'getSnapshot'>

export interface RendererInternalPageShortcutEvents {
  add: (listener: EventListener) => void
  available: () => boolean
  remove: (listener: EventListener) => void
}

function windowShortcutEvents(): RendererInternalPageShortcutEvents {
  return {
    add: (listener) => window.addEventListener(BROWSER_SHORTCUT_UNHANDLED_EVENT, listener),
    available: () => typeof window !== 'undefined',
    remove: (listener) => window.removeEventListener(BROWSER_SHORTCUT_UNHANDLED_EVENT, listener),
  }
}

export function shouldForwardShortcutToWebContents(
  webContents: NewtabHostWebContents | null | undefined,
): boolean {
  const rawUrl = (webContents as { url?: unknown } | null | undefined)?.url
  const surface = typeof rawUrl === 'string' ? parseRadiusCoreSurfaceUrl(rawUrl) : null
  return Boolean(surface && getRadiusCoreSurfaceAllowedHostChannels(surface.surfaceName)
    .includes(BROWSER_SHORTCUT_TRIGGER_CHANNEL))
}

/** Routes unhandled application shortcuts to the current internal page. */
export class RendererInternalPageShortcutForwardingService {
  private owner: object | null = null
  private source: InternalPageShortcutSource | null = null
  private listening = false

  constructor(
    private readonly events: RendererInternalPageShortcutEvents = windowShortcutEvents(),
    private readonly post: (
      webContents: NewtabHostWebContents,
      channel: string,
      payload: BrowserShortcutUnhandledEventDetail,
    ) => void = fanOutInternalPageMessage,
  ) {}

  bind(owner: object, source: InternalPageShortcutSource): void {
    if (!this.events.available()) {
      if (this.owner) this.stop()
      return
    }
    if (this.owner !== owner) {
      this.stop()
      this.owner = owner
      this.source = source
      this.events.add(this.handleEvent)
      this.listening = true
      return
    }
    this.source = source
  }

  release(owner: object): boolean {
    if (this.owner !== owner) return false
    this.stop()
    return true
  }

  private readonly handleEvent = (event: Event): void => {
    const detail = (event as CustomEvent<BrowserShortcutUnhandledEventDetail>).detail
    if (!detail?.id) return
    const snapshot = this.source?.getSnapshot()
    const activeTabId = snapshot?.activeTabId
      ?? snapshot?.tabs.find((tab) => tab.active)?.tabId
      ?? null
    if (detail.targetTabId !== undefined && detail.targetTabId !== activeTabId) return
    const webContents = activeTabId === null
      ? null
      : snapshot?.getWebContentsById(activeTabId) as NewtabHostWebContents | null
    if (!shouldForwardShortcutToWebContents(webContents)) return
    // This host has resolved the target. The page's shortcut transport has
    // no host tab store with which to validate targetTabId a second time.
    const pageEvent = { ...detail }
    delete pageEvent.targetTabId
    this.post(webContents, BROWSER_SHORTCUT_TRIGGER_CHANNEL, pageEvent)
  }

  private stop(): void {
    if (this.listening) this.events.remove(this.handleEvent)
    this.listening = false
    this.owner = null
    this.source = null
  }
}

export const rendererInternalPageShortcutForwardingService =
  new RendererInternalPageShortcutForwardingService()
