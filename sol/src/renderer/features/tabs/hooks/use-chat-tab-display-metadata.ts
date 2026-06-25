import * as React from 'react'

import { useCurrentProfile } from '@renderer/features/profiles/hooks/use-current-profile'
import {
  useChatHostActions,
  useChatHostState,
} from '@renderer/features/chat/host/browser-shell-chat-host'
import { deriveChatTabDisplayMetadata } from '@renderer/features/tabs/lib/chat-tab-display-title'
import { deriveTerminalTabDisplayMetadataForTab } from '@renderer/features/tabs/lib/terminal-tab-display-title'
import { parseChatPageUrl } from '@shared/chat/chat-url'
import { resolveProfileColor } from '@shared/profiles/palette'
import { useAppearance } from '@renderer/shared/hooks/use-appearance'
import type { useContentViewRuntime } from './use-contentview-runtime'

type ContentViewRuntime = ReturnType<typeof useContentViewRuntime>

export function useChatTabDisplayMetadata(runtime: Pick<ContentViewRuntime, 'browser' | 'setTabDisplayMetadata'>) {
  const {
    conversationsByScopeId,
    conversationFaviconStatusById,
    conversationHistoryByScopeId,
    projectsById,
  } = useChatHostState()
  const { setConversationFaviconStatus } = useChatHostActions()
  const { tabs } = runtime.browser
  const { setTabDisplayMetadata } = runtime
  const currentProfile = useCurrentProfile()
  const privateBrowsing = currentProfile?.offTheRecord === true
  const { effectiveTheme } = useAppearance({
    forceTheme: privateBrowsing ? 'dark' : undefined,
  })
  const faviconBadgeColor = React.useMemo(
    () => resolveProfileColor(currentProfile).hex,
    [currentProfile],
  )
  const activeTabId = React.useMemo(
    () => tabs.find((tab) => tab.active)?.tabId ?? null,
    [tabs],
  )
  const previousActiveTabIdRef = React.useRef<number | null>(activeTabId)
  const hasSeenActiveTabRef = React.useRef(activeTabId !== null)

  React.useEffect(() => {
    for (const tab of tabs) {
      const metadata =
        deriveTerminalTabDisplayMetadataForTab(tab, {
          faviconTheme: effectiveTheme,
        }) ??
        deriveChatTabDisplayMetadata(tab.url, {
          conversationsByScopeId,
          conversationFaviconStatusById,
          conversationHistoryByScopeId,
          faviconBadgeColor,
          faviconTheme: effectiveTheme,
          projectsById,
        })
      setTabDisplayMetadata(
        tab.tabId,
        metadata,
      )
    }
  }, [
    conversationFaviconStatusById,
    conversationHistoryByScopeId,
    conversationsByScopeId,
    effectiveTheme,
    faviconBadgeColor,
    projectsById,
    setTabDisplayMetadata,
    tabs,
  ])

  React.useEffect(() => {
    const previousActiveTabId = previousActiveTabIdRef.current
    if (previousActiveTabId === activeTabId) return

    previousActiveTabIdRef.current = activeTabId
    if (!hasSeenActiveTabRef.current) {
      hasSeenActiveTabRef.current = activeTabId !== null
      return
    }
    if (activeTabId !== null) {
      hasSeenActiveTabRef.current = true
    }

    const tabIdsToAcknowledge = new Set<number>()
    if (previousActiveTabId !== null) tabIdsToAcknowledge.add(previousActiveTabId)
    if (activeTabId !== null) tabIdsToAcknowledge.add(activeTabId)

    for (const tabId of tabIdsToAcknowledge) {
      const chatId = parseChatPageUrl(tabs.find((tab) => tab.tabId === tabId)?.url)
      if (chatId && conversationFaviconStatusById[chatId] === 'done') {
        setConversationFaviconStatus(chatId, null)
      }
    }
  }, [
    activeTabId,
    conversationFaviconStatusById,
    setConversationFaviconStatus,
    tabs,
  ])
}
