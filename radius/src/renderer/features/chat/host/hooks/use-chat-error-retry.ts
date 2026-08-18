import * as React from 'react'

import type { ChatMessage } from '@inspector/contracts'

import { getLastRetryableUserMessageText } from '../../components/chat-surface.helpers'
import type { useBrowserShellChatSession } from './use-browser-shell-chat-session'

type Session = ReturnType<typeof useBrowserShellChatSession>

/**
 * Build the chat surface's "Retry" button handler.
 *
 * Find the last retryable user turn, clear the error, and re-submit it as a
 * replacement run instead of appending a follow-up message. The retry keeps the
 * same text but intentionally does not reconstruct historical tab mentions or
 * attachments from the original composer context.
 */
export function useChatErrorRetry(
  session: Pick<Session, 'clearError' | 'resubmitMessage'>,
  messages: readonly ChatMessage[],
): () => void {
  return React.useCallback(() => {
    const last = getLastRetryableUserMessageText(messages)
    if (!last) {
      session.clearError()
      return
    }
    if (!last.text) {
      session.clearError()
      return
    }

    const message = messages[last.index]
    const metadata = message?.metadata
    const model = typeof metadata?.model === 'string' ? metadata.model : ''
    const provider = typeof metadata?.provider === 'string' ? metadata.provider : undefined

    session.clearError()
    void session.resubmitMessage({
      messageIndex: last.index,
      combinedMessage: last.text,
      metadata: typeof metadata?.htmlContent === 'string'
        ? { htmlContent: metadata.htmlContent }
        : undefined,
      body: {
        model,
        ...(provider ? { provider } : {}),
      },
      action: 'continueAndRevert',
    })
  }, [messages, session])
}
