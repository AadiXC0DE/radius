import type {
  ChatMessage,
  ChatPersistence,
  ChatPersistenceContext,
  PersistedChatSession,
} from '@inspector/contracts'
import type { BrowserShellChatPersistenceState } from '@shared/chat/history-contracts'

function rootFromContext(scopeId: string, context?: ChatPersistenceContext): string {
  return context?.persistenceRootPath?.trim() || scopeId
}

export const browserShellChatPersistence: ChatPersistence<
  ChatMessage,
  BrowserShellChatPersistenceState
> = {
  async load(
    scopeId,
    sessionId,
    context,
  ): Promise<PersistedChatSession<ChatMessage, BrowserShellChatPersistenceState>> {
    const persistenceRootPath = rootFromContext(scopeId, context)
    return window.browserShell.loadChatHistory({ scopeId, sessionId, persistenceRootPath })
  },

  async save(scopeId, sessionId, state, context): Promise<void> {
    const persistenceRootPath = rootFromContext(scopeId, context)
    const nextState = {
      messages: state.messages,
      persistence: state.persistence ?? { updatedAt: Date.now() },
    }

    await window.browserShell.saveChatHistory({ scopeId, sessionId, persistenceRootPath, state: nextState })
  },
}
