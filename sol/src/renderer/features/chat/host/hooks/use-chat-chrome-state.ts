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
  const routedConversationId = React.useMemo(() => parseChatPageUrl(cellUrl), [cellUrl])
  const hasMessageActivity = conversationHasMessageActivity(chatHostState, routedConversationId)

  return React.useMemo(
    () => ({
      addressBarDisplay,
      hasMessageActivity,
    }),
    [addressBarDisplay, hasMessageActivity],
  )
}
