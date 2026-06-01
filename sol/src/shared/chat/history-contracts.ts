import type { ChatMessage, PersistedChatSession } from '@inspector/contracts'

export const CHAT_HISTORY_LOAD_CHANNEL = 'browser-shell:chat-history:load'
export const CHAT_HISTORY_SAVE_CHANNEL = 'browser-shell:chat-history:save'

export type BrowserShellChatPersistenceState = {
  updatedAt: number
}

export type BrowserShellPersistedChatSession = PersistedChatSession<
  ChatMessage,
  BrowserShellChatPersistenceState
>

export type ChatHistoryLoadRequest = {
  scopeId: string
  sessionId: string
  persistenceRootPath?: string
}

export type ChatHistorySaveRequest = ChatHistoryLoadRequest & {
  state: BrowserShellPersistedChatSession
}
