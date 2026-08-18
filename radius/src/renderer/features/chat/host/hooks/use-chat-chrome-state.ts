import * as React from 'react'

import { parseChatPageUrl } from '@shared/chat/chat-url'
import {
  deriveChatAddressBarDisplayMetadata,
  type ChatAddressBarDisplayMetadata,
} from '@renderer/features/tabs/lib/chat-tab-display-title'

import { useChatHostChromeState } from '../browser-shell-chat-host'
import { conversationHasMessageActivity } from '../browser-shell-chat-host-selectors'
import { browserShellTabExtrasStore } from '@renderer/features/tabs/state/tab-extras-store'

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
  const chatHostState = useChatHostChromeState()
  const {
    activeConversationIdByBrowserTabId,
    conversationsByScopeId,
    conversationHistoryByScopeId,
    projectsById,
  } = chatHostState
  const tabExtras = React.useSyncExternalStore(
    browserShellTabExtrasStore.subscribe,
    () => browserTabId === null || browserTabId === undefined
      ? undefined
      : browserShellTabExtrasStore.getExtras(browserTabId),
    () => browserTabId === null || browserTabId === undefined
      ? undefined
      : browserShellTabExtrasStore.getExtras(browserTabId),
  )
  const tabExtrasById = React.useMemo(
    () => browserTabId === null || browserTabId === undefined || !tabExtras
      ? {}
      : { [browserTabId]: tabExtras },
    [browserTabId, tabExtras],
  )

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
  const fallbackConversationId =
    browserTabId === null || browserTabId === undefined
      ? null
      : activeConversationIdByBrowserTabId[browserTabId] ?? null
  const surfaceConversationId = routedConversationId ?? fallbackConversationId
  const hasMessageActivity = conversationHasMessageActivity(chatHostState, surfaceConversationId)

  return React.useMemo(
    () => ({
      addressBarDisplay,
      hasMessageActivity,
    }),
    [addressBarDisplay, hasMessageActivity],
  )
}
