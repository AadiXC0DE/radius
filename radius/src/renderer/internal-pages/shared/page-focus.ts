import { isBrowserFocusIntent, type BrowserFocusIntent } from '@shared/tabs/browser-focus-intent'
import type { ContentViewPageBridge } from '@renderer/lib/internal-pages/types'
import { observeFocusDebugDocument, recordFocusDebug } from '@renderer/features/navigation/lib/focus-debug-log'

export class PageFocusController {
  private intent: BrowserFocusIntent | null = null
  private pending = false
  private focusTarget: (() => boolean) | null = null
  private revision = 0
  private readonly documentHasFocus: () => boolean

  constructor(documentHasFocus: () => boolean) {
    this.documentHasFocus = documentHasFocus
  }

  update(value: unknown): void {
    if (!isBrowserFocusIntent(value)) {
      recordFocusDebug('composer.intent.invalid', this.getDebugState())
      return
    }
    const incoming = { requestId: value.requestId, targetTabId: value.targetTabId, target: value.target }
    recordFocusDebug('composer.intent.received', { ...this.getDebugState(), incoming })
    if (value.requestId <= (this.intent?.requestId ?? 0)) {
      recordFocusDebug('composer.intent.stale', { ...this.getDebugState(), incoming })
      return
    }
    this.intent = value
    this.revision += 1
    this.pending = value.target === 'chat-composer'
    this.flush()
  }

  capture(): number {
    return this.revision
  }

  requestComposerFocus(): boolean {
    const documentHasFocus = this.documentHasFocus()
    recordFocusDebug('composer.explicit-request', { ...this.getDebugState(), nativeDocumentHasFocus: documentHasFocus })
    if (!documentHasFocus) return false
    if (this.intent) this.intent = { ...this.intent, target: 'chat-composer' }
    this.revision += 1
    this.pending = true
    this.flush()
    return true
  }

  canFocus(revision = this.revision): boolean {
    const allowed = revision === this.revision && this.documentHasFocus() &&
      this.intent?.target !== 'address-bar' && this.intent?.target !== 'browser-chrome' &&
      this.intent?.target !== 'sidechat'
    if (!allowed) recordFocusDebug('composer.focus-denied', { ...this.getDebugState(), attemptedRevision: revision })
    return allowed
  }

  getDebugState(): Record<string, unknown> {
    const intent = this.intent
      ? { requestId: this.intent.requestId, targetTabId: this.intent.targetTabId, target: this.intent.target }
      : null
    return { intent, revision: this.revision, pending: this.pending, editorBound: this.focusTarget !== null }
  }

  bind(focusTarget: () => boolean): () => void {
    this.focusTarget = focusTarget
    recordFocusDebug('composer.bind', this.getDebugState())
    this.flush()
    return () => {
      recordFocusDebug('composer.unbind', { ...this.getDebugState(), matches: this.focusTarget === focusTarget })
      if (this.focusTarget === focusTarget) this.focusTarget = null
    }
  }

  flush(): void {
    if (!this.pending) return
    if (!this.canFocus() || !this.focusTarget) {
      recordFocusDebug('composer.flush-skipped', this.getDebugState())
      return
    }
    const revision = this.revision
    this.pending = false
    recordFocusDebug('composer.focus-before', this.getDebugState())
    const focused = this.focusTarget()
    if (!focused && revision === this.revision) this.pending = true
    recordFocusDebug('composer.focus-after', { ...this.getDebugState(), attemptedRevision: revision, focused })
  }

  cancelPending(): void {
    recordFocusDebug('composer.cancel', this.getDebugState())
    this.revision += 1
    this.pending = false
  }
}

export const pageFocus = new PageFocusController(() => document.hasFocus())
let connectedBridge: ContentViewPageBridge | null = null
let disconnectBridge: (() => void) | null = null
let listening = false

export function connectPageFocus(): void {
  const connect = () => {
    const bridge = window.contentViewPage
    if (!bridge || bridge === connectedBridge) return
    disconnectBridge?.()
    connectedBridge = bridge
    recordFocusDebug('composer.bridge-connected', pageFocus.getDebugState())
    disconnectBridge = bridge.onMessage('newtab:focus-intent', (intent) => pageFocus.update(intent))
  }
  if (!listening) {
    listening = true
    observeFocusDebugDocument('internal-page', () => pageFocus.getDebugState())
    window.addEventListener('electron-contentview-page-ready', connect)
    window.addEventListener('focus', () => pageFocus.flush(), true)
    document.addEventListener('pointerdown', () => pageFocus.cancelPending(), true)
  }
  connect()
}
