import * as React from 'react'
import { useCurrentProfile } from '@renderer/features/profiles/hooks/use-current-profile'
import {
  useChatHostActions,
  type BrowserShellHostBrowserTab,
} from '@renderer/features/chat/host/browser-shell-chat-host'
import { registerTabDestroyedCleanup } from '@renderer/features/tabs/state/tab-destroyed-cleanup'
import {
  ensureFaviconDataUri,
  getCachedFaviconDataUri,
  getFaviconCacheSnapshot,
  subscribeFaviconCache,
} from '@renderer/shared/lib/favicon-cache'
import type { BrowserShellBrowserViewContext } from '@shared/chat/contracts'
import {
  DEFAULT_CHAT_CHROME_TITLE,
  getBrowserShellWindowTitle,
  getBrowserTabChromeTitle,
} from '@renderer/features/tabs/lib/browser-tab-title'
import type { BrowserTab } from './use-contentview-runtime'

export function browserHostTabFromBrowserTab(tab: BrowserTab): BrowserShellHostBrowserTab {
  const rawFavicon = tab.favicons[0]
  return {
    tabId: tab.tabId,
    browserTabId: tab.browserTabId,
    rendererWebContentsId: tab.rendererWebContentsId,
    title: getBrowserTabChromeTitle(tab),
    url: tab.url,
    // Chat pages run in their own renderer and cannot resolve a remote favicon
    // through this tab's WebContents source. Publish only the same render-ready
    // data URI that the tab chrome consumes.
    favicon: getCachedFaviconDataUri(rawFavicon),
    active: tab.active,
  }
}

export function useActiveTabHostSync(
  tabs: BrowserTab[],
  activeTab: BrowserTab | null,
  activeBrowserViewContext: BrowserShellBrowserViewContext | null,
): BrowserShellHostBrowserTab[] {
  const faviconCacheSnapshot = React.useSyncExternalStore(
    subscribeFaviconCache,
    getFaviconCacheSnapshot,
    getFaviconCacheSnapshot,
  )
  const currentProfile = useCurrentProfile()
  const {
    removeBrowserTab,
    setActiveBrowserTabContext,
    setActiveBrowserViewContext,
    syncBrowserTabs,
  } = useChatHostActions()
  const activeTabId = activeTab?.tabId ?? null
  const activeTabDisplayTitle = activeTab?.displayTitle ?? null
  const activeTabTitle = activeTab?.title ?? null
  const activeTabLabel = React.useMemo(
    () => {
      const displayTitle = activeTabDisplayTitle?.trim()
      if (displayTitle) return displayTitle
      return activeTabTitle?.trim() || DEFAULT_CHAT_CHROME_TITLE
    },
    [activeTabDisplayTitle, activeTabTitle],
  )
  const activeWindowTitle = React.useMemo(
    () => getBrowserShellWindowTitle(activeTab),
    [activeTab],
  )
  React.useEffect(() => {
    for (const tab of tabs) {
      void ensureFaviconDataUri(tab.favicons[0])
    }
  }, [tabs])
  const hostTabs = React.useMemo(
    () => {
      // Re-read cached favicon data whenever asynchronous Chromium favicon
      // resolution advances, even when the tab array identity is unchanged.
      void faviconCacheSnapshot
      return tabs.map(browserHostTabFromBrowserTab)
    },
    [faviconCacheSnapshot, tabs],
  )
  const activeTabContext = React.useMemo(
    () => activeTabId !== null
      ? {
          browserTabId: activeTabId,
          profileId: currentProfile?.id ?? null,
          label: activeTabLabel,
        }
      : null,
    [
      activeTabId,
      activeTabLabel,
      currentProfile?.id,
    ],
  )

  React.useEffect(() => {
    syncBrowserTabs(hostTabs)
  }, [hostTabs, syncBrowserTabs])

  React.useEffect(() => {
    for (const tab of tabs) {
      registerTabDestroyedCleanup(
        tab.tabId,
        'chat-host:remove-browser-tab',
        () => removeBrowserTab(tab.tabId),
      )
    }
  }, [removeBrowserTab, tabs])

  React.useEffect(() => {
    if (typeof document === 'undefined') return
    document.title = activeWindowTitle
  }, [activeWindowTitle])

  React.useEffect(() => {
    setActiveBrowserViewContext(activeBrowserViewContext)
  }, [activeBrowserViewContext, setActiveBrowserViewContext])

  React.useEffect(() => {
    if (!activeTabContext) return
    setActiveBrowserTabContext(activeTabContext)
  }, [activeTabContext, setActiveBrowserTabContext])

  return hostTabs
}
