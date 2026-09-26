import { isBrowserFocusIntent, type BrowserFocusIntent } from '@shared/tabs/browser-focus-intent'
import type { ContentViewPageBridge } from '@renderer/lib/internal-pages/types'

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
    if (!isBrowserFocusIntent(value) || value.requestId <= (this.intent?.requestId ?? 0)) return
    this.intent = value
    this.revision += 1
    this.pending = value.target === 'chat-composer'
    this.flush()
  }

  capture(): number {
    return this.revision
  }

  requestComposerFocus(): boolean {
    if (!this.documentHasFocus()) return false
    if (this.intent) this.intent = { ...this.intent, target: 'chat-composer' }
    this.revision += 1
    this.pending = true
    this.flush()
    return true
  }

  requestInitialComposerFocus(): void {
    this.revision += 1
    this.pending = true
    this.flush()
  }

  canFocus(revision = this.revision): boolean {
    return revision === this.revision && this.documentHasFocus() &&
      this.intent?.target !== 'address-bar' && this.intent?.target !== 'browser-chrome' &&
      this.intent?.target !== 'sidechat'
  }

  bind(focusTarget: () => boolean): () => void {
    this.focusTarget = focusTarget
    this.flush()
    return () => {
      if (this.focusTarget === focusTarget) this.focusTarget = null
    }
  }

  flush(): void {
    if (!this.pending || !this.canFocus() || !this.focusTarget) return
    const revision = this.revision
    this.pending = false
    if (!this.focusTarget() && revision === this.revision) this.pending = true
  }

  cancelPending(): void {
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
    disconnectBridge = bridge.onMessage('newtab:focus-intent', (intent) => pageFocus.update(intent))
  }
  if (!listening) {
    listening = true
    window.addEventListener('electron-contentview-page-ready', connect)
    window.addEventListener('focus', () => pageFocus.flush(), true)
    document.addEventListener('pointerdown', () => pageFocus.cancelPending(), true)
  }
  connect()
}
