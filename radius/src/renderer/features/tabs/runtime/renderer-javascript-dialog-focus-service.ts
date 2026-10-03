import type { NativeBrowserShellTabsSource } from '@renderer/features/native-shell/native-browser-shell-tabs-source'
import type { BrowserShellJavaScriptDialogFocusOwnerRequest } from '@shared/dialogs/contracts'
import { findLeafByTabId, findSlotContainingTab } from '../lib/tab-slots'

type Source = Pick<NativeBrowserShellTabsSource, 'getSnapshot'>
type Events = {
  available: () => boolean
  subscribe: (listener: (request: BrowserShellJavaScriptDialogFocusOwnerRequest) => void) => () => void
}

/** Window-scoped activation; selecting the owning pane must leave first responder in its dialog. */
export class RendererJavaScriptDialogFocusService {
  private owner: object | null = null
  private source: Source | null = null
  private unsubscribe: (() => void) | null = null

  constructor(private readonly events: Events = {
    available: () => typeof window !== 'undefined'
      && typeof window.browserShell?.onJavaScriptDialogFocusOwner === 'function',
    subscribe: (listener) => window.browserShell.onJavaScriptDialogFocusOwner(listener),
  }) {}

  bind(owner: object, source: Source): void {
    if (this.owner === owner && this.source === source) return
    if (this.owner) this.release(this.owner)
    if (!this.events.available()) return
    this.owner = owner
    this.source = source
    this.unsubscribe = this.events.subscribe((request) => {
      if (this.owner !== owner || this.source !== source) return
      const snapshot = source.getSnapshot()
      if (!snapshot.tabs.some((tab) => tab.tabId === request.ownerTabId)) return
      const slot = findSlotContainingTab(snapshot.splitLayout, request.ownerTabId)
      const ownerLeaf = slot ? findLeafByTabId(slot.root, request.ownerTabId) : null
      void snapshot.setActiveTab(request.ownerTabId, {
        focus: 'preserve', ...(ownerLeaf ? { focusedCellId: ownerLeaf.id } : {}),
      }).catch((error) => {
        console.warn('[browser-shell] failed to activate JavaScript dialog owner', error)
      })
    })
  }

  release(owner: object): void {
    if (this.owner !== owner) return
    this.owner = null
    this.source = null
    this.unsubscribe?.()
    this.unsubscribe = null
  }
}

export const rendererJavaScriptDialogFocusService = new RendererJavaScriptDialogFocusService()
