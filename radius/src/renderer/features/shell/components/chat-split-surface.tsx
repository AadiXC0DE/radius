import * as React from 'react'

import { ChatSurface } from '@renderer/features/chat/components/chat-surface'
import { useChatConversations } from '@renderer/features/chat/context/chat-conversations-context'
import { useCurrentProfile } from '@renderer/features/profiles/hooks/use-current-profile'
import { normalizeChatChromeTitle } from '@renderer/features/tabs/lib/browser-tab-title'

interface ChatSplitSurfaceProps {
  browserTabId: number
  chatId: string
  label: string
}

/**
 * Renders an in-cell chat surface for a browser tab whose URL parses
 * as a chat-page URL. Resolves the conversation identity from the
 * chat-conversations context and falls back to a not-found state when
 * direct navigation points at an unknown chat id.
 */
export function ChatSplitSurface({
  browserTabId,
  chatId,
  label,
}: ChatSplitSurfaceProps) {
  const currentProfile = useCurrentProfile()
  const {
    findConversationForTab,
    getBrowserTabExtras,
    getConversationHistoryForScope,
    getConversationsForScope,
    getScopeIdForTab,
    openConversationFromHistory,
    setActiveConversation,
  } = useChatConversations()
  const extras = getBrowserTabExtras(browserTabId)
  const request = React.useMemo(() => ({
    browserTabId,
    profileId: extras?.profileId ?? currentProfile?.id ?? null,
    projectPath: extras?.projectPath,
    projectLabel: extras?.projectLabel,
    browsingSessionId: extras?.browsingSessionId,
    persistenceRootPath: extras?.persistenceRootPath,
    label: normalizeChatChromeTitle(label),
    conversationId: chatId,
  }), [
    browserTabId,
    chatId,
    currentProfile?.id,
    extras?.browsingSessionId,
    extras?.persistenceRootPath,
    extras?.profileId,
    extras?.projectLabel,
    extras?.projectPath,
    label,
  ])
  const identity = findConversationForTab(request)
  const preferredScopeId = React.useMemo(
    () => getScopeIdForTab(request),
    [getScopeIdForTab, request],
  )
  const resolvedScopeId = identity?.scopeId ?? preferredScopeId

  React.useEffect(() => {
    const openMatch = getConversationsForScope(resolvedScopeId).some((conversation) => conversation.id === chatId)
    const historyMatch = getConversationHistoryForScope(resolvedScopeId).some((conversation) => conversation.id === chatId)
    if (openMatch) {
      setActiveConversation(browserTabId, chatId)
      return
    }

    if (historyMatch) {
      openConversationFromHistory(resolvedScopeId, browserTabId, chatId)
      return
    }
  }, [
    browserTabId,
    chatId,
    getConversationHistoryForScope,
    getConversationsForScope,
    openConversationFromHistory,
    resolvedScopeId,
    setActiveConversation,
  ])

  if (!identity) {
    const historyMatch = getConversationHistoryForScope(resolvedScopeId).some((conversation) => conversation.id === chatId)
    return (
      <div className="flex h-full items-center justify-center px-6 text-center text-sm text-(--browser-chrome-icon-disabled)">
        {historyMatch ? 'Opening chat...' : 'Chat not found'}
      </div>
    )
  }

  return <ChatSurface conversationIdentity={identity} presentation="fullscreen" surfaceId={`chat-page:${browserTabId}`} />
}
