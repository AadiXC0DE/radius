import type { NativeBrowserShellTabsSource } from '@renderer/features/native-shell/native-browser-shell-tabs-source'

import {
  wireContentFetchIntoTabManager,
  type WireContentFetchOptions,
} from './wired-into-tab-manager'

type ContentFetchTabsSource = Pick<NativeBrowserShellTabsSource, 'getSnapshot' | 'subscribe'>

export interface RendererContentFetchDependencies {
  prefetchHint: (request: {
    tabId: string
    url: string
    reason: 'tab-focus'
  }) => void
  wire: (options: WireContentFetchOptions) => () => void
}

const DEFAULT_DEPENDENCIES: RendererContentFetchDependencies = {
  prefetchHint: (request) => {
    window.browserShell?.contentFetch?.prefetchHint?.(request)
  },
  wire: wireContentFetchIntoTabManager,
}

/** Owns page-extraction registration and active-tab prefetch outside React. */
export class RendererContentFetchService {
  private owner: object | null = null
  private source: ContentFetchTabsSource | null = null
  private unsubscribeSource: (() => void) | null = null
  private unwire: (() => void) | null = null
  private lastPrefetchKey: string | null = null

  constructor(private readonly dependencies = DEFAULT_DEPENDENCIES) {}

  bind(owner: object, source: ContentFetchTabsSource): void {
    if (this.owner === owner && this.source === source) {
      this.publishPrefetch()
      return
    }

    this.stop()
    this.owner = owner
    this.source = source
    this.unwire = this.dependencies.wire({
      getWebContentsById: (tabId) => {
        const snapshot = this.currentSnapshot(owner)
        return snapshot?.getWebContentsById(tabId) ?? null
      },
      getCurrentState: (tabId) => {
        const tab = this.currentSnapshot(owner)?.tabs.find((candidate) => (
          candidate.tabId === tabId
        ))
        return tab ? { url: tab.url ?? '', title: tab.displayTitle || tab.title || '' } : null
      },
    })
    this.unsubscribeSource = source.subscribe(this.publishPrefetch)
    this.publishPrefetch()
  }

  release(owner: object): boolean {
    if (this.owner !== owner) return false
    this.stop()
    return true
  }

  private currentSnapshot(owner: object) {
    return this.owner === owner ? this.source?.getSnapshot() ?? null : null
  }

  private readonly publishPrefetch = (): void => {
    const snapshot = this.source?.getSnapshot()
    const activeTab = snapshot?.activeTabId === null || snapshot?.activeTabId === undefined
      ? null
      : snapshot.tabs.find((tab) => tab.tabId === snapshot.activeTabId) ?? null
    const url = activeTab?.url?.trim() || null
    const nextKey = activeTab && url ? `${activeTab.tabId}\n${url}` : null
    if (nextKey === this.lastPrefetchKey) return
    this.lastPrefetchKey = nextKey
    if (!activeTab || !url) return
    this.dependencies.prefetchHint({
      tabId: `tab:${activeTab.tabId}`,
      url,
      reason: 'tab-focus',
    })
  }

  private stop(): void {
    this.unsubscribeSource?.()
    this.unsubscribeSource = null
    this.unwire?.()
    this.unwire = null
    this.owner = null
    this.source = null
    this.lastPrefetchKey = null
  }
}

export const rendererContentFetchService = new RendererContentFetchService()
