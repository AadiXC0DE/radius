import { parseTerminalPopoutPageUrl } from '@shared/internal-pages/urls'
import { TERMINAL_INTERRUPT_COMMAND_EVENT } from '@renderer/features/terminal/terminal-tab-command-store'
import type { NativeBrowserShellTabsSource } from '@renderer/features/native-shell/native-browser-shell-tabs-source'
import type { WebContentsHandle } from './tab-manager'

type TerminalShortcutAction = 'new-tab' | 'close-tab'

type TerminalCommandWebContents = WebContentsHandle & {
  internalPages?: {
    postMessage?: (channel: string, payload?: unknown) => void
    send?: (channel: string, payload?: unknown) => void
  }
  sendToInternalPage?: (channel: string, payload?: unknown) => void
}

interface TerminalShortcutEventTarget {
  addEventListener: (type: string, listener: EventListener) => void
  removeEventListener: (type: string, listener: EventListener) => void
}

interface RendererTerminalShortcutServiceDependencies {
  eventTarget?: () => TerminalShortcutEventTarget | null
  reportFocus?: (focused: boolean) => void
}

function defaultEventTarget(): TerminalShortcutEventTarget | null {
  return typeof window === 'undefined' ? null : window
}

function defaultReportFocus(focused: boolean): void {
  if (typeof window === 'undefined') return
  window.browserShell?.setBrowserTabShortcutFocus?.({
    source: 'content-terminal',
    terminal: focused,
  })
}

function sendToTerminalPage(
  webContents: TerminalCommandWebContents,
  channel: string,
): boolean {
  const canSend = typeof webContents.sendToInternalPage === 'function'
    || typeof webContents.internalPages?.postMessage === 'function'
    || typeof webContents.internalPages?.send === 'function'
  if (!canSend) return false
  // These are aliases of the same transport, not independent recipients.
  if (webContents.sendToInternalPage) webContents.sendToInternalPage(channel, {})
  else if (webContents.internalPages?.postMessage) webContents.internalPages.postMessage(channel, {})
  else webContents.internalPages?.send?.(channel, {})
  return true
}

/**
 * Window-lifetime terminal shortcut scope for Chromium-backed tab surfaces.
 *
 * Focus is transient presentation state. The active tab and WebContents are
 * always resolved from the authoritative native source at command time.
 */
export class RendererTerminalShortcutService {
  private owner: object | null = null
  private source: NativeBrowserShellTabsSource | null = null
  private focusedTabId: number | null = null
  private reportedFocus: boolean | null = null
  private unsubscribeSource: (() => void) | null = null
  private eventTarget: TerminalShortcutEventTarget | null = null
  private readonly getEventTarget: () => TerminalShortcutEventTarget | null
  private readonly reportFocus: (focused: boolean) => void

  constructor(dependencies: RendererTerminalShortcutServiceDependencies = {}) {
    this.getEventTarget = dependencies.eventTarget ?? defaultEventTarget
    this.reportFocus = dependencies.reportFocus ?? defaultReportFocus
  }

  bind(owner: object, source: NativeBrowserShellTabsSource): void {
    if (this.owner === owner && this.source === source) {
      this.publishFocus()
      return
    }
    this.clear(false)
    this.focusedTabId = null
    this.owner = owner
    this.source = source
    this.unsubscribeSource = source.subscribe(() => this.publishFocus())
    this.eventTarget = this.getEventTarget()
    this.eventTarget?.addEventListener(
      TERMINAL_INTERRUPT_COMMAND_EVENT,
      this.handleInterruptCommand,
    )
    this.publishFocus()
  }

  release(owner: object): boolean {
    if (this.owner !== owner) return false
    this.clear(true)
    this.owner = null
    this.source = null
    this.focusedTabId = null
    return true
  }

  setFocused(tabId: number, focused: boolean): void {
    if (!this.owner || !this.source || !Number.isFinite(tabId)) return
    if (focused) {
      this.focusedTabId = tabId
    } else if (this.focusedTabId === tabId) {
      this.focusedTabId = null
    }
    this.publishFocus()
  }

  runFocused(action: TerminalShortcutAction): boolean {
    const snapshot = this.source?.getSnapshot()
    const activeTabId = snapshot?.activeTabId ?? null
    const webContents = activeTabId === null
      ? null
      : snapshot?.getWebContentsById(activeTabId) as TerminalCommandWebContents | null
    if (!webContents || webContents.isDestroyed) return false
    const activeIsTerminalPage = parseTerminalPopoutPageUrl(webContents.url) !== null
    // A full terminal page is a browser tab. Cmd+W closes that tab through the
    // native model and Cmd+T opens the browser picker, even before its JS loads.
    // Only embedded terminal docks own the local terminal-tab shortcuts.
    if (activeIsTerminalPage || this.focusedTabId !== webContents.id) return false

    const channel = action === 'new-tab' ? 'terminal:new-tab' : 'terminal:close-tab'
    const sent = sendToTerminalPage(webContents, channel)
    if (!sent && this.focusedTabId === webContents.id) {
      this.focusedTabId = null
      this.publishFocus()
    }
    return sent
  }

  private readonly handleInterruptCommand: EventListener = (event) => {
    const detail = (event as CustomEvent<{ browserTabId?: unknown }>).detail
    const browserTabId = typeof detail?.browserTabId === 'number'
      ? detail.browserTabId
      : null
    const webContents = browserTabId === null
      ? null
      : this.source?.getSnapshot().getWebContentsById(browserTabId) as
        | TerminalCommandWebContents
        | null
    if (!webContents || webContents.isDestroyed) return
    sendToTerminalPage(webContents, 'terminal:interrupt-command')
  }

  private publishFocus(): void {
    const snapshot = this.source?.getSnapshot()
    const activeTabId = snapshot?.activeTabId ?? null
    const webContents = activeTabId === null
      ? null
      : snapshot?.getWebContentsById(activeTabId) as TerminalCommandWebContents | null
    if (
      this.focusedTabId !== null
      && !snapshot?.tabs.some((tab) => tab.tabId === this.focusedTabId)
    ) {
      this.focusedTabId = null
    }
    const terminalFocused = Boolean(
      webContents
      && !webContents.isDestroyed
      && this.focusedTabId === webContents.id
      && parseTerminalPopoutPageUrl(webContents.url) === null,
    )
    if (this.reportedFocus === terminalFocused) return
    this.reportedFocus = terminalFocused
    this.reportFocus(terminalFocused)
  }

  private clear(reportBlur: boolean): void {
    this.unsubscribeSource?.()
    this.unsubscribeSource = null
    if (this.eventTarget) {
      this.eventTarget.removeEventListener(
        TERMINAL_INTERRUPT_COMMAND_EVENT,
        this.handleInterruptCommand,
      )
    }
    this.eventTarget = null
    if (reportBlur && this.reportedFocus !== false) this.reportFocus(false)
    this.reportedFocus = null
  }
}

export const rendererTerminalShortcutService = new RendererTerminalShortcutService()
