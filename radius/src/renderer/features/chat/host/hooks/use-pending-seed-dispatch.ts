import * as React from 'react'
import type { ChatAttachment, MentionContextDescriptor } from '@inspector/contracts'

import type { ActiveConversationIdentity } from '../../context/chat-conversations-state'

export function usePendingSeedDispatch({
  activeConversation,
  pendingSeed,
  pendingSeedMentionContexts,
  pendingSeedHtmlContent,
  pendingSeedImageAttachments,
  isStreaming,
  clearPendingSeedForBrowserTab,
  onSendSeed,
}: {
  activeConversation: ActiveConversationIdentity
  pendingSeed: string | null
  pendingSeedMentionContexts?: MentionContextDescriptor[]
  pendingSeedHtmlContent?: string
  pendingSeedImageAttachments?: ChatAttachment[]
  isStreaming: boolean
  clearPendingSeedForBrowserTab: (browserTabId: number) => void
  onSendSeed: (
    text: string,
    mentionContexts?: MentionContextDescriptor[],
    htmlContent?: string,
    imageAttachments?: ChatAttachment[],
  ) => void
}) {
  const seedDispatchedRef = React.useRef<string | null>(null)

  React.useEffect(() => {
    if (!pendingSeed) return
    const seedKey = `${activeConversation.scopeId}:${activeConversation.conversation.id}:${pendingSeed}`
    if (seedDispatchedRef.current === seedKey) return
    if (isStreaming) return
    seedDispatchedRef.current = seedKey
    clearPendingSeedForBrowserTab(activeConversation.browserTabId)
    onSendSeed(pendingSeed, pendingSeedMentionContexts, pendingSeedHtmlContent, pendingSeedImageAttachments)
  }, [
    activeConversation.browserTabId,
    activeConversation.conversation.id,
    activeConversation.scopeId,
    clearPendingSeedForBrowserTab,
    isStreaming,
    onSendSeed,
    pendingSeed,
    pendingSeedHtmlContent,
    pendingSeedImageAttachments,
    pendingSeedMentionContexts,
  ])
}
