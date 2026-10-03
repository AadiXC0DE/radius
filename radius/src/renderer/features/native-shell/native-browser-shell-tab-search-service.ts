import type { BrowserTab } from '@renderer/features/tabs/runtime/browser-tab-model'
import {
  applyTabSearchPopoverResponse,
  buildTabSearchPopoverEntries,
  loadTabSearchRecentlyClosedEntries,
  prefetchTabSearchFavicons,
} from '@renderer/features/tabs/lib/tab-search-menu'
import type { NativeBrowserShellIntent } from '@shared/native-shell/contracts'
import type {
  TabSearchHoverPreviewEvent,
  TabSearchPopoverHideRequest,
  TabSearchPopoverShowRequest,
  TabSearchPopoverShowResponse,
  TabSearchRecentlyClosedEntry,
} from '@shared/tab-search/contracts'
import type { NativeBrowserShellTabPreviewController } from './native-browser-shell-split-menu-service'

type OpenTabSearchIntent = Extract<
  NativeBrowserShellIntent,
  { action: 'open-tab-search' }
>

export interface NativeBrowserShellTabSearchActions {
  activeTabId: number | null
  tabs: readonly BrowserTab[]
  addTab: (url?: string) => Promise<unknown> | unknown
  restoreRecentlyClosedEntry: (target: {
    id: string
    type?: 'tab' | 'tabGroup' | 'window'
  }) => Promise<unknown> | unknown
  setActiveTab: (tabId: number) => Promise<unknown> | unknown
}

export interface NativeBrowserShellTabSearchHost {
  hide: (request: TabSearchPopoverHideRequest) => Promise<boolean>
  loadRecentlyClosed: () => Promise<TabSearchRecentlyClosedEntry[]>
  prepareFavicons: (tabs: readonly BrowserTab[]) => Promise<void>
  reportError: (error: unknown) => void
  show: (request: TabSearchPopoverShowRequest) => Promise<TabSearchPopoverShowResponse>
  subscribePreview: (
    listener: (event: TabSearchHoverPreviewEvent) => void,
  ) => () => void
}

function createPromptId(): string {
  const suffix = typeof globalThis.crypto?.randomUUID === 'function'
    ? globalThis.crypto.randomUUID()
    : `${Date.now()}:${Math.random().toString(36).slice(2)}`
  return `native-tab-search:${suffix}`
}

export function createWindowNativeBrowserShellTabSearchHost(): NativeBrowserShellTabSearchHost {
  return {
    hide: (request) => window.browserShell.hideTabSearchPopover(request),
    loadRecentlyClosed: loadTabSearchRecentlyClosedEntries,
    prepareFavicons: prefetchTabSearchFavicons,
    reportError: (error) => console.error('[native-browser-shell] tab search failed', error),
    show: (request) => window.browserShell.showTabSearchPopover(request),
    subscribePreview: (listener) => window.browserShell.onTabSearchHoverPreview(listener),
  }
}

/**
 * Non-React coordinator for native tab search. It owns prompt lifetime and
 * transient preview routing, while selection, creation, and restoration stay
 * behind the existing Electron-backed semantic actions.
 */
export class NativeBrowserShellTabSearchService {
  private generation = 0
  private promptId: string | null = null

  constructor(
    private readonly getActions: () => NativeBrowserShellTabSearchActions,
    private readonly host: NativeBrowserShellTabSearchHost,
    private readonly preview: NativeBrowserShellTabPreviewController,
  ) {}

  async open(intent: OpenTabSearchIntent): Promise<void> {
    if (this.promptId) return
    const actions = this.getActions()
    const promptId = createPromptId()
    const generation = ++this.generation
    this.promptId = promptId
    let unsubscribePreview: (() => void) | null = null
    const isCurrent = () => this.promptId === promptId && this.generation === generation

    try {
      await this.host.prepareFavicons(actions.tabs)
      if (!isCurrent()) return
      const recentlyClosedEntries = await this.host.loadRecentlyClosed()
      if (!isCurrent()) return
      unsubscribePreview = this.host.subscribePreview((payload) => {
        if (isCurrent() && payload.promptId === promptId) {
          this.preview.set(payload.tabId)
        }
      })
      const result = await this.host.show({
        promptId,
        anchorRect: intent.anchorRect,
        tabs: buildTabSearchPopoverEntries(actions.tabs, actions.activeTabId),
        recentlyClosedEntries,
        placement: 'above',
        presentationTarget: 'native-shell-tab-search-control',
      })
      if (!isCurrent()) return
      await applyTabSearchPopoverResponse(result, {
        addTab: actions.addTab,
        restoreRecentlyClosedEntry: actions.restoreRecentlyClosedEntry,
        selectTab: actions.setActiveTab,
      })
    } catch (error) {
      if (isCurrent()) this.host.reportError(error)
    } finally {
      unsubscribePreview?.()
      if (isCurrent()) {
        this.promptId = null
        this.preview.set(null)
      }
    }
  }

  dispose(): void {
    const promptId = this.promptId
    this.generation += 1
    this.promptId = null
    this.preview.set(null)
    if (promptId) void this.host.hide({ promptId })
  }
}
