import * as React from 'react'
import {
  subscribeToNewtabStartChat,
} from '@renderer/features/tabs/internal-pages/newtab-events'
import { debugChatSend } from '@renderer/features/chat/debug/chat-send-debug-log'
import { useLatestRef } from '@renderer/shared/hooks/use-latest-ref'
import type { OpenChatInCurrentTabOptions } from './use-chat-tab-routing'

export function useNewtabStartChatSubscription(
  startChatInCurrentTab: (options: OpenChatInCurrentTabOptions) => Promise<number | null>,
) {
  // Latest-ref so the window listener stays attached across the parent
  // provider's frequent re-renders. Without this, the effect tears down +
  // re-registers on every render, and a synchronous dispatch from observeState
  // can fall into the gap (see browser-shell debug log r3 H9).
  const handlerRef = useLatestRef(startChatInCurrentTab)

  React.useEffect(() => {
    return subscribeToNewtabStartChat(({
      prompt,
      browserTabId,
      navigationMode,
      runtime,
      mentionContexts,
      htmlContent,
      imageAttachments,
      clientMessageId,
      displayText,
      quoteAttachments,
      tabAttachments,
    }) => {
      debugChatSend('newtab-subscription:open-chat-in-current-tab', {
        browserTabId,
        promptLength: prompt.length,
        navigationMode: navigationMode ?? null,
        hasRuntime: Boolean(runtime),
        mentionContextCount: mentionContexts?.length ?? 0,
        imageAttachmentCount: imageAttachments?.length ?? 0,
        hasHtmlContent: Boolean(htmlContent),
        clientMessageId: clientMessageId ?? null,
      })
      void handlerRef.current({
        browserTabId,
        navigationMode,
        runtime,
        ...(clientMessageId
          ? {
              initialMessage: {
                clientMessageId,
                text: prompt,
                displayText: displayText?.trim() || prompt,
                htmlContent,
                mentionContexts,
                imageAttachments,
                quoteAttachments,
                tabAttachments,
              },
            }
          : {
              seedPrompt: prompt,
              seedMentionContexts: mentionContexts,
              seedHtmlContent: htmlContent,
              seedImageAttachments: imageAttachments,
            }),
      })
    })
  }, [handlerRef])
}
