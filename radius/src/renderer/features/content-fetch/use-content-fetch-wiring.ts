import * as React from 'react'

import { wireContentFetchIntoTabManager } from './wired-into-tab-manager.ts'

/**
 * `executeJavaScript` is declared on `ContentViewElement` in
 * `global.d.ts` but not on the upstream `ElectronWebContents` interface
 * we'd ideally extend (its full shape lives in the Chromium fork's
 * `contentview-element.d.ts`, which isn't checked into this workspace).
 * We therefore type the wiring boundary as a structural slice and let
 * the call site cast its runtime handle to this shape.
 */
export interface ContentFetchWebContentsLike {
  executeJavaScript?: <T = unknown>(code: string, userGesture?: boolean) => Promise<T>
  observeState?: (callback: (state: unknown) => void) => () => void
}

interface UseContentFetchWiringOptions {
  /** Resolve a tabId to a webContents-shaped handle. */
  getWebContentsById: (tabId: number) => ContentFetchWebContentsLike | null
  getCurrentState: (tabId: number) => { url: string; title: string } | null
  /** Active browser tab — used to send prefetch hints on focus. */
  activeTab: { tabId: number; url?: string | null } | null
}

/**
 * Wire renderer-side content-fetch IPC into the tab manager and emit
 * prefetch hints whenever the active tab changes.
 *
 * Two responsibilities live here:
 *   1. **Extract handler.** Main asks for outerHTML / integration
 *      results through `browserShell.contentFetch.onExtractRequest`;
 *      the registered handler resolves `tabId → WebContentsHandle` via
 *      the supplied `getWebContentsById` and runs JS on the matching
 *      contentview.
 *   2. **Active-tab prefetch hint.** Main de-dupes per `(partition, url)`
 *      so this stays cheap on rapid tab switches.
 *
 * Both effects were previously inlined in `TabsContextProvider`;
 * extracting them here keeps the provider focused on tab/router
 * concerns and makes the wiring testable in isolation.
 */
export function useContentFetchWiring({
  getWebContentsById,
  getCurrentState,
  activeTab,
}: UseContentFetchWiringOptions): void {
  React.useEffect(() => {
    return wireContentFetchIntoTabManager({
      getWebContentsById,
      getCurrentState,
    })
  }, [getWebContentsById, getCurrentState])

  const activeTabId = activeTab?.tabId
  const activeTabUrl = activeTab?.url ?? null

  React.useEffect(() => {
    if (!activeTabUrl || activeTabId === undefined) return
    const prefetch = window.browserShell?.contentFetch?.prefetchHint
    if (typeof prefetch !== 'function') return
    prefetch({
      tabId: `tab:${activeTabId}`,
      url: activeTabUrl,
      reason: 'tab-focus',
    })
  }, [activeTabId, activeTabUrl])
}
