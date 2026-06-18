import * as React from 'react'

import { parseChatPageUrl } from '@shared/chat/chat-url'
import {
  deriveChatAddressBarDisplayMetadata,
  type ChatAddressBarDisplayMetadata,
} from '@renderer/features/tabs/lib/chat-tab-display-title'

import type { BrowserShellChatHostState } from '../browser-shell-chat-host'
import { useChatHostState } from '../browser-shell-chat-host'
import { conversationHasMessageActivity } from '../browser-shell-chat-host-selectors'

export type ChatChromeState = {
  addressBarDisplay: ChatAddressBarDisplayMetadata | null
  hasMessageActivity: boolean
}

function getActiveChatConversationId(
  rawUrl: string,
  tabExtrasById: BrowserShellChatHostState['tabExtrasById'],
  browserTabId: number | null | undefined,
): string | null {
  const routedChatId = parseChatPageUrl(rawUrl)
  if (routedChatId) return routedChatId
  if (browserTabId === null || browserTabId === undefined) return null
  return tabExtrasById[browserTabId]?.activeConversationId ?? null
}

export function useChatChromeState({
  browserTabId,
  cellUrl,
}: {
  browserTabId?: number | null
  cellUrl: string
}): ChatChromeState {
  const chatHostState = useChatHostState()
  const { conversationsByScopeId, conversationHistoryByScopeId, projectsById, tabExtrasById } = chatHostState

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
  const activeConversationId = React.useMemo(
    () => getActiveChatConversationId(cellUrl, tabExtrasById, browserTabId),
    [browserTabId, cellUrl, tabExtrasById],
  )
  const hasMessageActivity = conversationHasMessageActivity(chatHostState, activeConversationId)

  return React.useMemo(
    () => ({
      addressBarDisplay,
      hasMessageActivity,
    }),
    [addressBarDisplay, hasMessageActivity],
  )
}
