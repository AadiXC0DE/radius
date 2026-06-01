import * as React from 'react'

import { useBrowserShellChatHost } from '@renderer/features/chat/host/browser-shell-chat-host'
import { isBookmarkableUrl } from '@renderer/features/bookmarks/lib/url'
import type { BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type { TabHoverCardActionEvent } from '@renderer/features/tabs/hooks/use-tab-hover-card'
import {
  applySplitWithTabMenuResponse,
  buildSplitWithTabMenuEntries,
  canChatWithTab,
  dispatchTabHoverCardAction,
  isTabBookmarked,
  SPLIT_MENU_HOVER_DELAY_MS,
  type HoverCardBookmarksHost,
} from '@renderer/features/tabs/lib/tab-hover-card-actions'
import {
  ensureFaviconDataUri,
  getCachedFaviconDataUri,
} from '@renderer/shared/lib/favicon-cache'
import { useTabs } from '@renderer/features/tabs/context/tabs-context'

function generateSplitMenuPromptId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `split-with-tab:${crypto.randomUUID()}`
  }
  return `split-with-tab:${Math.random().toString(36).slice(2)}-${Date.now()}`
}

export function useTabHoverCardActions() {
  const {
    getWebContentsById,
    setActiveTab,
    setPopoverPreviewTabId,
    setTabPinned,
    splitTabWithNewTab,
    splitTabWithTab,
    tabs,
  } = useTabs()
  const { openDocked } = useBrowserShellChatHost()
  const tabsRef = React.useRef(tabs)
  tabsRef.current = tabs
  const splitMenuTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const splitMenuPromptIdRef = React.useRef<string | null>(null)

  const clearSplitMenuTimer = React.useCallback(() => {
    if (splitMenuTimerRef.current === null) return
    clearTimeout(splitMenuTimerRef.current)
    splitMenuTimerRef.current = null
  }, [])

  const hideOpenSplitMenu = React.useCallback(() => {
    const promptId = splitMenuPromptIdRef.current
    if (!promptId) return
    void window.browserShell.hideSplitWithTabMenu({ promptId })
    splitMenuPromptIdRef.current = null
    setPopoverPreviewTabId(null)
  }, [setPopoverPreviewTabId])

  const splitSourceWithNewTab = React.useCallback(
    async (sourceTabId: number) => {
      await setActiveTab(sourceTabId)
      await splitTabWithNewTab('right')
    },
    [setActiveTab, splitTabWithNewTab],
  )

  const splitSourceWithExistingTab = React.useCallback(
    async (sourceTabId: number, selectedTabId: number) => {
      if (sourceTabId === selectedTabId) return
      await setActiveTab(sourceTabId)
      await splitTabWithTab(selectedTabId, 'right')
    },
    [setActiveTab, splitTabWithTab],
  )

  const showSplitMenu = React.useCallback(
    async (event: TabHoverCardActionEvent) => {
      if (splitMenuPromptIdRef.current) return
      const liveTabs = tabsRef.current
      const sourceTab = liveTabs.find((tab) => tab.tabId === event.tabId)
      if (!sourceTab) return

      const otherTabs = liveTabs.filter((tab) => tab.tabId !== sourceTab.tabId)
      await Promise.all(otherTabs.map((tab) => ensureFaviconDataUri(tab.favicons[0])))

      const promptId = generateSplitMenuPromptId()
      splitMenuPromptIdRef.current = promptId
      const unsubscribePreview = window.browserShell.onTabSearchHoverPreview((payload) => {
        if (payload.promptId !== promptId) return
        setPopoverPreviewTabId(payload.tabId)
      })

      try {
        const response = await window.browserShell.showSplitWithTabMenu({
          promptId,
          anchorRect: event.anchorRect,
          coordinateSpace: event.anchorCoordinateSpace,
          placement: event.splitMenuPlacement,
          tabs: buildSplitWithTabMenuEntries(
            sourceTab.tabId,
            liveTabs,
            getCachedFaviconDataUri,
          ),
        })
        await applySplitWithTabMenuResponse(response, sourceTab.tabId, {
          splitSourceWithExistingTab,
          splitSourceWithNewTab,
        })
      } catch (error) {
        console.error('[browser-shell] split-with-tab menu from hover card failed', error)
      } finally {
        unsubscribePreview()
        if (splitMenuPromptIdRef.current === promptId) {
          splitMenuPromptIdRef.current = null
        }
        setPopoverPreviewTabId(null)
      }
    },
    [
      setPopoverPreviewTabId,
      splitSourceWithExistingTab,
      splitSourceWithNewTab,
    ],
  )

  const scheduleSplitMenu = React.useCallback(
    (event: TabHoverCardActionEvent) => {
      clearSplitMenuTimer()
      splitMenuTimerRef.current = setTimeout(() => {
        splitMenuTimerRef.current = null
        void showSplitMenu(event)
      }, SPLIT_MENU_HOVER_DELAY_MS)
    },
    [clearSplitMenuTimer, showSplitMenu],
  )

  React.useEffect(() => {
    return () => {
      clearSplitMenuTimer()
      hideOpenSplitMenu()
    }
  }, [clearSplitMenuTimer, hideOpenSplitMenu])

  const handleActionButton = React.useCallback(
    (event: TabHoverCardActionEvent) => {
      void dispatchTabHoverCardAction(event, {
        clearSplitMenuTimer,
        getTabs: () => tabsRef.current,
        getWebContentsById: (tabId) => getWebContentsById(tabId) as HoverCardBookmarksHost | null,
        hideOpenSplitMenu,
        openDocked,
        scheduleSplitMenu,
        setActiveTab,
        setTabPinned,
        splitSourceWithNewTab,
      })
    },
    [
      clearSplitMenuTimer,
      getWebContentsById,
      hideOpenSplitMenu,
      openDocked,
      scheduleSplitMenu,
      setActiveTab,
      setTabPinned,
      splitSourceWithNewTab,
    ],
  )

  const getActionPayload = React.useCallback(
    (tab: BrowserTab) => {
      const showBookmarkAction = isBookmarkableUrl(tab.url)
      return {
        onActionButton: handleActionButton,
        pinned: tab.pinned === true,
        showChatAction: canChatWithTab(tab),
        showBookmarkAction,
        resolveBookmarkFilled: showBookmarkAction
          ? () => (
              isTabBookmarked(getWebContentsById(tab.tabId) as HoverCardBookmarksHost | null, tab)
            )
          : () => false,
      }
    },
    [getWebContentsById, handleActionButton],
  )

  return React.useMemo(() => ({ getActionPayload }), [getActionPayload])
}
