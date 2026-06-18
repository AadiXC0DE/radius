import * as React from 'react'

import { parseChatPageUrl } from '@shared/chat/chat-url'
import {
  deriveChatAddressBarDisplayMetadata,
  type ChatAddressBarDisplayMetadata,
} from '@renderer/features/tabs/lib/chat-tab-display-title'

import { useChatHostState } from '../browser-shell-chat-host'
import { conversationHasMessageActivity } from '../browser-shell-chat-host-selectors'

export type ChatChromeState = {
  addressBarDisplay: ChatAddressBarDisplayMetadata | null
  hasMessageActivity: boolean
}

function getSurfaceConversationId(
  rawUrl: string,
  activeConversationIdByBrowserTabId: Record<number, string | undefined>,
  browserTabId: number | null | undefined,
): string | null {
  const routedConversationId = parseChatPageUrl(rawUrl)
  if (routedConversationId) return routedConversationId
  if (browserTabId === null || browserTabId === undefined) return null
  return activeConversationIdByBrowserTabId[browserTabId] ?? null
}

export function useChatChromeState({
  browserTabId,
  cellUrl,
}: {
  browserTabId?: number | null
  cellUrl: string
}): ChatChromeState {
  const chatHostState = useChatHostState()
  const {
    activeConversationIdByBrowserTabId,
    conversationsByScopeId,
    conversationHistoryByScopeId,
    projectsById,
    tabExtrasById,
  } = chatHostState

  const addressBarDisplay = React.useMemo(
    () =>
      deriveChatAddressBarDisplayMetadata(
        cellUrl,
        {
          conversationsByScopeId,
          conversationHistoryByScopeId,
          projectsById,
          tabExtrasById,
        },
        browserTabId ?? null,
      ),
    [
      browserTabId,
      cellUrl,
      conversationHistoryByScopeId,
      conversationsByScopeId,
      projectsById,
      tabExtrasById,
    ],
  )
  const surfaceConversationId = React.useMemo(
    () => getSurfaceConversationId(cellUrl, activeConversationIdByBrowserTabId, browserTabId),
    [activeConversationIdByBrowserTabId, browserTabId, cellUrl],
  )
  const hasMessageActivity = conversationHasMessageActivity(chatHostState, surfaceConversationId)

  return React.useMemo(
    () => ({
      addressBarDisplay,
      hasMessageActivity,
    }),
    [addressBarDisplay, hasMessageActivity],
  )
}
