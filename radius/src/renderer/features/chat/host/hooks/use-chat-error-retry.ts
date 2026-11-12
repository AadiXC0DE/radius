import * as React from 'react'

import type { ChatMessage } from '@inspector/contracts'
import * as agentErrorModule from '@inspector/chat-core/agent-error'

import { getLastRetryableUserMessageText } from '../../components/chat-surface.helpers'
import type { useBrowserShellChatSession } from './use-browser-shell-chat-session'

type Session = ReturnType<typeof useBrowserShellChatSession>
const { isImageCountLimitError } = (Reflect.get(agentErrorModule, 'default') ?? agentErrorModule) as typeof agentErrorModule

/**
 * Build the chat surface's "Retry" button handler.
 *
 * Image-limit recovery appends a continuation, preserving completed work.
 * Other errors find the last retryable user turn and re-submit it as a
 * replacement run instead of appending a follow-up message. The retry keeps the
 * same text but intentionally does not reconstruct historical tab mentions or
 * attachments from the original composer context.
 */
export function useChatErrorRetry(
  session: Pick<Session, 'clearError' | 'resubmitMessage' | 'sendMessage' | 'error' | 'chatContext'>,
  messages: readonly ChatMessage[],
): () => void {
  const recoveryInFlight = React.useRef<Session['error']>(null)
  return React.useCallback(() => {
    if (session.chatContext.runtime.provider === 'codex-bridge' && isImageCountLimitError(session.error)) {
      const error = session.error
      if (recoveryInFlight.current === error) return
      recoveryInFlight.current = error
      session.clearError()
      void session.sendMessage({
        text: 'Continue the interrupted task from the last completed step. Use the recovered conversation and tool results; do not repeat actions that already succeeded. Reopen earlier images only if needed.',
        metadata: { codexContextRecovery: 'image-limit' },
      }).finally(() => {
        if (recoveryInFlight.current === error) recoveryInFlight.current = null
      })
      return
    }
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
