import * as React from 'react'
import {
  subscribeToNewtabStartChat,
  type NewtabNavigationMode,
  type NewtabRuntimeSelectionRequest,
} from '@renderer/features/tabs/internal-pages/newtab-events'
import type { ChatAttachment, MentionContextDescriptor } from '@inspector/contracts'
import { useLatestRef } from '@renderer/shared/hooks/use-latest-ref'

export function useNewtabStartChatSubscription(
  openChatInCurrentTab: (options: {
    browserTabId: number
    seedPrompt: string
    seedMentionContexts?: MentionContextDescriptor[]
    seedHtmlContent?: string
    seedImageAttachments?: ChatAttachment[]
    forceNewConversation?: boolean
    navigationMode?: NewtabNavigationMode
    transitionInPlace?: boolean
    runtime?: NewtabRuntimeSelectionRequest
  }) => Promise<number | null>,
) {
  // Latest-ref so the window listener stays attached across the parent
  // provider's frequent re-renders. Without this, the effect tears down +
  // re-registers on every render, and a synchronous dispatch from observeState
  // can fall into the gap (see browser-shell debug log r3 H9).
  const handlerRef = useLatestRef(openChatInCurrentTab)

  React.useEffect(() => {
    return subscribeToNewtabStartChat(({
      prompt,
      browserTabId,
      navigationMode,
      runtime,
      mentionContexts,
      htmlContent,
      imageAttachments,
    }) => {
      void handlerRef.current({
        browserTabId,
        seedPrompt: prompt,
        seedMentionContexts: mentionContexts,
        seedHtmlContent: htmlContent,
        seedImageAttachments: imageAttachments,
        forceNewConversation: true,
        navigationMode,
        transitionInPlace: true,
        runtime,
      })
    })
  }, [handlerRef])
}
