import {
  isCurrentBrowserFocusIntent,
  requestBrowserFocus,
} from '../lib/browser-focus-intent'
import type { BrowserFocusIntent } from '@shared/tabs/browser-focus-intent'

export interface RendererOmniboxSessionContentView {
  blur: () => void
  focus: () => void
  focusGuest?: () => boolean
  getBoundWebContentsId?: () => number | null | undefined
  isConnected: boolean
}

export interface RendererOmniboxSessionOwner {
  token: object
  tabId: number | null
  webContentsId: number | null
  blurAddressInput: () => void
  focusPage?: (webContentsId: number | null) => boolean
  getContentViewElement: () => RendererOmniboxSessionContentView | null
  notifyFocusChanged: (promptId: string, active: boolean) => void
  onCleanup: () => void
  onPageFocusRestored?: (webContentsId: number | null) => void
  onPageFocusSuspended?: (webContentsId: number | null) => void
}

export interface RendererOmniboxSessionLifecycleHost {
  hideOverlay: (promptId: string) => Promise<boolean>
  reportError: (message: string, detail: unknown) => void
  schedule: (callback: () => void) => void
}

type ActiveRendererOmniboxSession = {
  focusIntent: BrowserFocusIntent
  epoch: number
  inputUnsubscribe: (() => void) | null
  owner: RendererOmniboxSessionOwner
  promptId: string
  suspendedContentView: RendererOmniboxSessionContentView | null
  suspendedWebContentsId: number | null
}

export type RendererOmniboxSessionBeginResult =
  | { status: 'existing'; promptId: string }
  | { status: 'started'; promptId: string }

function createPromptId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? `omnibar:${crypto.randomUUID()}`
    : `omnibar:${Math.random().toString(36).slice(2)}-${Date.now()}`
}

/**
 * Window-scoped owner for native omnibox prompt lifetime and focus transfer.
 *
 * It owns no suggestion or navigation policy. Those remain injected by the
 * current semantic adapter until they can move to a Chromium-backed service.
 */
export class RendererOmniboxSessionLifecycleService {
  private activeSession: ActiveRendererOmniboxSession | null = null
  private lifecycleEpoch = 0
  private readonly closingPrompts = new Set<string>()
  private readonly openedListeners = new Set<() => void>()
  private readonly closedListeners = new Set<() => void>()
  private readonly pageFocusRestorers = new Set<(intent: BrowserFocusIntent) => boolean>()

  subscribeOpened(listener: () => void): () => void {
    this.openedListeners.add(listener)
    return () => { this.openedListeners.delete(listener) }
  }

  subscribeClosed(listener: () => void): () => void {
    this.closedListeners.add(listener)
    return () => { this.closedListeners.delete(listener) }
  }

  /** Route restoration through the guest readiness coordinator when mounted. */
  subscribePageFocusRestore(listener: (intent: BrowserFocusIntent) => boolean): () => void {
    this.pageFocusRestorers.add(listener)
    return () => { this.pageFocusRestorers.delete(listener) }
  }

  constructor(private readonly host: RendererOmniboxSessionLifecycleHost) {}

  begin(owner: RendererOmniboxSessionOwner): RendererOmniboxSessionBeginResult {
    const current = this.activeSession
    if (
      current &&
      current.owner.token === owner.token &&
      current.owner.tabId === owner.tabId &&
      current.owner.webContentsId === owner.webContentsId
    ) {
      return { status: 'existing', promptId: current.promptId }
    }
    if (current) void this.hide('owner-changed')

    const promptId = createPromptId()
    const contentView = owner.getContentViewElement()
    const boundWebContentsId = contentView?.getBoundWebContentsId?.()
      ?? owner.webContentsId
      ?? owner.tabId
      ?? null
    const ownerWebContentsId = owner.webContentsId ?? owner.tabId
    const suspendedTargetWebContentsId = ownerWebContentsId ?? boundWebContentsId
    const canSuspend = Boolean(
      suspendedTargetWebContentsId !== null &&
      (
        !contentView ||
        ownerWebContentsId === null ||
        boundWebContentsId === null ||
        boundWebContentsId === ownerWebContentsId
      ),
    )
    const suspendedContentView = canSuspend ? contentView : null
    const suspendedWebContentsId = canSuspend ? suspendedTargetWebContentsId : null
    this.activeSession = {
      focusIntent: requestBrowserFocus(owner.tabId, 'address-bar'),
      epoch: ++this.lifecycleEpoch,
      inputUnsubscribe: null,
      owner,
      promptId,
      suspendedContentView,
      suspendedWebContentsId,
    }
    for (const listener of this.openedListeners) listener()
    owner.blurAddressInput()
    suspendedContentView?.blur()
    if (suspendedWebContentsId !== null) {
      owner.onPageFocusSuspended?.(suspendedWebContentsId)
    }
    owner.notifyFocusChanged(promptId, true)
    return { status: 'started', promptId }
  }

  isOpen(): boolean {
    return this.activeSession !== null
  }

  isPageFocusBlocked(): boolean {
    return this.isOpen() || this.closingPrompts.size > 0
  }

  isCurrentPrompt(promptId: string): boolean {
    return this.activeSession?.promptId === promptId
  }

  isOwnedBy(token: object): boolean {
    return this.activeSession?.owner.token === token
  }

  matchesTarget(tabId: number | null, webContentsId: number | null): boolean {
    const owner = this.activeSession?.owner
    return Boolean(
      owner && owner.tabId === tabId && owner.webContentsId === webContentsId,
    )
  }

  currentPromptId(): string | null {
    return this.activeSession?.promptId ?? null
  }

  setInputSubscription(promptId: string, unsubscribe: () => void): boolean {
    const session = this.activeSession
    if (!session || session.promptId !== promptId) {
      unsubscribe()
      return false
    }
    session.inputUnsubscribe?.()
    session.inputUnsubscribe = unsubscribe
    return true
  }

  finish(promptId: string, restorePageFocus = true): boolean {
    const session = this.release(promptId)
    if (!session) return false
    this.cleanup(session)
    if (restorePageFocus) this.schedulePageFocusRestore(session)
    for (const listener of this.closedListeners) listener()
    return true
  }

  releaseOwner(token: object, reason: string): boolean {
    if (!this.isOwnedBy(token)) return false
    void this.hide(reason)
    return true
  }

  async hide(reason: string): Promise<boolean> {
    const session = this.activeSession
    if (!session) return false
    this.activeSession = null
    this.closingPrompts.add(session.promptId)
    try {
      this.cleanup(session)
      return await this.host.hideOverlay(session.promptId)
    } catch (error) {
      this.host.reportError('[omnibox] native overlay hide failed', {
        error,
        promptId: session.promptId,
        reason,
      })
      return false
    } finally {
      this.closingPrompts.delete(session.promptId)
      if (!['unmount', 'active-tab-change', 'owner-changed', 'host-disposed'].includes(reason)) {
        this.schedulePageFocusRestore(session)
      }
      for (const listener of this.closedListeners) listener()
    }
  }

  private release(promptId: string): ActiveRendererOmniboxSession | null {
    if (this.activeSession?.promptId !== promptId) return null
    const session = this.activeSession
    this.activeSession = null
    return session
  }

  private cleanup(session: ActiveRendererOmniboxSession): void {
    session.inputUnsubscribe?.()
    session.owner.notifyFocusChanged(session.promptId, false)
    session.owner.onCleanup()
    session.owner.blurAddressInput()
  }

  private schedulePageFocusRestore(session: ActiveRendererOmniboxSession): void {
    if (!isCurrentBrowserFocusIntent(session.focusIntent)) return
    const suspendedContentView = session.suspendedContentView
    if (!suspendedContentView && session.suspendedWebContentsId === null) return
    const restoration = requestBrowserFocus(session.owner.tabId, 'page')
    this.host.schedule(() => {
      if (!isCurrentBrowserFocusIntent(restoration)) return
      if (this.lifecycleEpoch !== session.epoch) return
      if (this.activeSession) return
      for (const restore of this.pageFocusRestorers) {
        if (restore(restoration)) return
      }
      try {
        if (session.owner.focusPage?.(session.suspendedWebContentsId) === true) {
          session.owner.onPageFocusRestored?.(session.suspendedWebContentsId)
          return
        }
      } catch {
        // Preserve the temporary DOM fallback if native focus rejects.
      }
      if (!suspendedContentView) return
      const currentElement = session.owner.getContentViewElement()
      if (currentElement !== suspendedContentView || !currentElement.isConnected) return
      const currentWebContentsId = currentElement.getBoundWebContentsId?.() ?? null
      if (
        session.suspendedWebContentsId !== null &&
        currentWebContentsId !== null &&
        currentWebContentsId !== session.suspendedWebContentsId
      ) return
      if (currentElement.focusGuest?.() !== true) currentElement.focus()
      session.owner.onPageFocusRestored?.(
        currentWebContentsId ?? session.suspendedWebContentsId,
      )
    })
  }
}

export const rendererOmniboxSessionLifecycleService =
  new RendererOmniboxSessionLifecycleService({
    hideOverlay: (promptId) => window.browserShell.hideOmnibarOverlay({ promptId }),
    reportError: (message, detail) => console.warn(message, detail),
    schedule: (callback) => {
      window.setTimeout(callback, 0)
    },
  })
