import * as React from 'react'

import type { ChatMessage } from '@inspector/contracts'

import { getLastUserText } from '../../components/chat-surface.helpers'
import type { useBrowserShellChatSession } from './use-browser-shell-chat-session'

type Session = ReturnType<typeof useBrowserShellChatSession>

/**
 * Build the chat surface's "Retry" button handler.
 *
 * Mirrors the desktop's `handleErrorRetry` (ChatWindow.tsx:1883-1913):
 * find the last user turn, slice it (and any in-flight assistant
 * reply) off the transcript, clear the error, and re-send the same
 * text with the current runtime selection. The attachments / mention
 * contexts attached to the original turn are not replayed because the
 * surface no longer holds them at this point.
 */
export function useChatErrorRetry(
  session: Pick<Session, 'clearError' | 'setMessages' | 'sendMessage'>,
  messages: readonly ChatMessage[],
): () => void {
  return React.useCallback(() => {
    const last = getLastUserText(messages)
    if (!last) {
      session.clearError()
      return
    }
    if (!last.text) {
      session.clearError()
      return
    }

    session.setMessages(messages.slice(0, last.index))
    session.clearError()
    void session.sendMessage({ text: last.text })
  }, [messages, session])
}
