import type { NativeBrowserShellTabsSource } from '@renderer/features/native-shell/native-browser-shell-tabs-source'
import type { BrowserShellPagePopupCompletedEvent } from '@shared/tabs/page-popup'

type PagePopupFocusSource = Pick<NativeBrowserShellTabsSource, 'getSnapshot'>

export interface RendererPagePopupFocusEvents {
  available: () => boolean
  subscribe: (listener: (event: BrowserShellPagePopupCompletedEvent) => void) => () => void
  warn: (message: string, error: unknown) => void
}

function windowPagePopupFocusEvents(): RendererPagePopupFocusEvents {
  return {
    available: () => (
      typeof window !== 'undefined'
      && typeof window.browserShell?.onPagePopupCompleted === 'function'
    ),
    subscribe: (listener) => window.browserShell.onPagePopupCompleted(listener),
    warn: (message, error) => console.warn(message, error),
  }
}

/** Restores focus to a completed page popup's live source tab at window scope. */
export class RendererPagePopupFocusService {
  private owner: object | null = null
  private source: PagePopupFocusSource | null = null
  private unsubscribe: (() => void) | null = null

  constructor(private readonly events: RendererPagePopupFocusEvents = windowPagePopupFocusEvents()) {}

  bind(owner: object, source: PagePopupFocusSource): void {
    if (!this.events.available()) {
      if (this.owner) this.stop()
      return
    }
    if (this.owner === owner && this.source === source) return
    this.stop()
    this.owner = owner
    this.source = source
    this.unsubscribe = this.events.subscribe((event) => {
      if (this.owner !== owner || this.source !== source) return
      const sourceTabId = typeof event.sourceTabId === 'number' ? event.sourceTabId : null
      if (sourceTabId === null) return
      const snapshot = source.getSnapshot()
      if (!snapshot.tabs.some((tab) => tab.tabId === sourceTabId)) return
      void snapshot.setActiveTab(sourceTabId).catch((error) => {
        if (this.owner === owner && this.source === source) {
          this.events.warn('[browser-shell] failed to focus completed page popup source tab', error)
        }
      })
    })
  }

  release(owner: object): boolean {
    if (this.owner !== owner) return false
    this.stop()
    return true
  }

  private stop(): void {
    this.unsubscribe?.()
    this.unsubscribe = null
    this.owner = null
    this.source = null
  }
}

export const rendererPagePopupFocusService = new RendererPagePopupFocusService()
