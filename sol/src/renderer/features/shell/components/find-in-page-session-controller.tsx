import * as React from 'react'

import { useTabsFrame } from '@renderer/features/tabs/context/tabs-context'
import { useBrowserShellFrame } from '@renderer/features/shell/contexts/browser-shell-frame-context'
import { useFindInPageSession } from '@renderer/features/shell/hooks/use-find-in-page-session'

const FOCUSED_CONTENT_SELECTOR = '.browser-split-cell[data-focused="true"] .browser-split-content'

/**
 * Single window-scoped find-in-page session. Mounted ONCE inside
 * `BrowserShellFrameShell`; replaces the previous per-cell controller
 * (one session per split cell) so we have a single IPC session and a
 * single set of effects regardless of how many cells are open.
 *
 * Targets:
 *   - `webContents` resolved from the focused tab id
 *   - `contentViewElement` pulled live from the active-contentview
 *     registry via `useSyncExternalStore` for reactivity
 *   - `getContentContainer` does a DOM query for the focused cell's
 *     content container so the session doesn't need a per-cell ref
 *     plumbed through context
 */
export function FindInPageSessionController() {
  const frame = useBrowserShellFrame()
  const { getContentViewElement, subscribeContentViewChange } = useTabsFrame()

  const contentViewElement = React.useSyncExternalStore(
    subscribeContentViewChange,
    getContentViewElement,
  )

  // Use the active focused cell's tabId so find re-targets across
  // focus changes within a split slot AND across slot/tab switches.
  const focusedLeaf = frame.activeCellId ? frame.findLeaf(frame.activeCellId) : null
  const focusedTabId = focusedLeaf?.tabId ?? frame.activeTabId
  const webContents = frame.getWebContentsById(focusedTabId)
  const url = frame.tabs.find((tab) => tab.tabId === focusedTabId)?.url

  const getContentContainer = React.useCallback(
    () => document.querySelector<HTMLElement>(FOCUSED_CONTENT_SELECTOR),
    [],
  )

  useFindInPageSession({
    webContents,
    contentViewElement,
    getContentContainer,
    url,
  })

  return null
}
