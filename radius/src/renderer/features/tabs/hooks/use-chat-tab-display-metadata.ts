import * as React from 'react'

import { useCurrentProfile } from '@renderer/features/profiles/hooks/use-current-profile'
import {
  useChatHostActions,
  useChatHostState,
} from '@renderer/features/chat/host/browser-shell-chat-host'
import {
  deriveChatTabDisplayMetadata,
  deriveFileViewerTabDisplayMetadata,
  deriveProjectGitDiffTabDisplayMetadata,
} from '@renderer/features/tabs/lib/chat-tab-display-title'
import {
  applyTerminalDisplayToTabMetadata,
  deriveTerminalTabDisplayMetadataForTab,
} from '@renderer/features/tabs/lib/terminal-tab-display-title'
import { useTerminalTabDisplaySnapshot } from '@renderer/features/terminal/terminal-tab-display-store'
import { useTerminalTabCommandRunningSnapshot } from '@renderer/features/terminal/terminal-tab-command-store'
import { deriveProjectSettingsTabDisplayMetadata } from '@renderer/features/tabs/lib/project-settings-tab-display-metadata'
import { parseChatPageUrl } from '@shared/chat/chat-url'
import { tabDiscardProtectionReason } from '@renderer/features/tabs/lib/chat-tab-discard-protection'
import { resolveProfileColor } from '@shared/profiles/palette'
import { useAppearance } from '@renderer/shared/hooks/use-appearance'
import { useProjectGitDiffTabStatsSnapshot } from '@renderer/features/tabs/state/project-git-diff-tab-stats-store'
import type { useContentViewRuntime } from './use-contentview-runtime'

type ContentViewRuntime = ReturnType<typeof useContentViewRuntime>

export function useChatTabDisplayMetadata(runtime: Pick<
  ContentViewRuntime,
  'browser' | 'setTabAutoDiscardable' | 'setTabDisplayMetadata'
>) {
  const {
    conversationsByScopeId,
    conversationFaviconStatusById,
    conversationHoverPreviewTextById,
    conversationHistoryByScopeId,
    projectsById,
  } = useChatHostState()
  const { setConversationFaviconStatus } = useChatHostActions()
  const diffStatsByTabId = useProjectGitDiffTabStatsSnapshot()
  const terminalCommandRunningByTabId = useTerminalTabCommandRunningSnapshot()
  const terminalDisplayByTabId = useTerminalTabDisplaySnapshot()
  const { tabs } = runtime.browser
  const { setTabAutoDiscardable, setTabDisplayMetadata } = runtime
  const currentProfile = useCurrentProfile()
  const { effectiveTheme } = useAppearance()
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
      const chatId = parseChatPageUrl(tab.url)
      const protectionReason = tabDiscardProtectionReason({
        active: tab.tabId === activeTabId,
        chatFaviconStatus: chatId ? conversationFaviconStatusById[chatId] : null,
        pinned: tab.pinned,
        terminalCommandRunning: terminalCommandRunningByTabId.get(tab.tabId) === true,
      })
      const autoDiscardable = protectionReason === null
      if (tab.autoDiscardable !== autoDiscardable) {
        setTabAutoDiscardable(tab.tabId, autoDiscardable)
      }

      const terminalDisplay = terminalDisplayByTabId.get(tab.tabId) ?? null
      const metadata =
        deriveTerminalTabDisplayMetadataForTab(tab, {
          faviconTheme: effectiveTheme,
          terminalDisplay,
        }) ??
        deriveProjectSettingsTabDisplayMetadata(tab.url, {
          faviconTheme: effectiveTheme,
        }) ??
        // A chat tab can still carry live terminal display state when its
        // terminal dock is fullscreen and covering the page.
        applyTerminalDisplayToTabMetadata(
          deriveChatTabDisplayMetadata(tab.url, {
            conversationsByScopeId,
            conversationFaviconStatusById,
            conversationHoverPreviewTextById,
            conversationHistoryByScopeId,
            faviconBadgeColor,
            faviconTheme: effectiveTheme,
            projectsById,
          }),
          terminalDisplay,
        ) ??
        deriveProjectGitDiffTabDisplayMetadata(tab.url, tab.tabId, {
          diffStatsByTabId,
        }) ??
        deriveFileViewerTabDisplayMetadata(tab.url)
      setTabDisplayMetadata(
        tab.tabId,
        metadata,
      )
    }
  }, [
    conversationFaviconStatusById,
    conversationHoverPreviewTextById,
    activeTabId,
    conversationHistoryByScopeId,
    conversationsByScopeId,
    diffStatsByTabId,
    effectiveTheme,
    faviconBadgeColor,
    projectsById,
    setTabDisplayMetadata,
    setTabAutoDiscardable,
    tabs,
    terminalCommandRunningByTabId,
    terminalDisplayByTabId,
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

  React.useEffect(() => {
    if (activeTabId === null) return
    const activeChatId = parseChatPageUrl(tabs.find((tab) => tab.tabId === activeTabId)?.url)
    if (activeChatId && conversationFaviconStatusById[activeChatId] === 'done') {
      setConversationFaviconStatus(activeChatId, null)
    }
  }, [
    activeTabId,
    conversationFaviconStatusById,
    setConversationFaviconStatus,
    tabs,
  ])
}
