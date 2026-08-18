import { ipcMain } from 'electron'

import {
  CHAT_CONVERSATIONS_UPSERT_CHANNEL,
  CHAT_HISTORY_LOAD_CHANNEL,
  CHAT_HISTORY_SAVE_CHANNEL,
  type BrowserShellPersistedChatSession,
  type ChatConversationsUpsertRequest,
  type ChatConversationsUpsertResponse,
  type ChatHistoryLoadRequest,
  type ChatHistorySaveRequest,
} from '@shared/chat/history-contracts'

import {
  getChatConversationIndexStore,
  SqliteChatConversationIndexStore,
  type SqliteChatConversationIndexStore as SqliteChatConversationIndexStoreType,
} from './chat-conversation-index.ts'
import { SqliteChatHistoryStore } from './chat-history-store.ts'
import { openAgentChatDatabase } from './chat-sqlite.ts'

export {
  getChatConversationIndexStore,
  SqliteChatConversationIndexStore,
} from './chat-conversation-index.ts'
export { SqliteChatHistoryStore } from './chat-history-store.ts'

type ChatHistoryHandlerOptions = {
  conversationIndex?: SqliteChatConversationIndexStoreType
  onConversationIndexChanged?: () => void
}

export function registerChatHistoryHandlers(
  store?: SqliteChatHistoryStore,
  options: ChatHistoryHandlerOptions = {},
): void {
  const chatDatabase = store ? null : openAgentChatDatabase()
  const conversationIndex = options.conversationIndex
    ?? (chatDatabase ? new SqliteChatConversationIndexStore(chatDatabase) : getChatConversationIndexStore())
  const historyStore = store ?? new SqliteChatHistoryStore(chatDatabase ?? undefined, conversationIndex)
  const notifyConversationIndexChanged = () => {
    options.onConversationIndexChanged?.()
  }

  ipcMain.handle(CHAT_HISTORY_LOAD_CHANNEL, async (_event, request: ChatHistoryLoadRequest) => {
    return await historyStore.load(request) as BrowserShellPersistedChatSession
  })

  ipcMain.handle(CHAT_HISTORY_SAVE_CHANNEL, async (_event, request: ChatHistorySaveRequest) => {
    await historyStore.save(request)
    notifyConversationIndexChanged()
  })

  ipcMain.handle(
    CHAT_CONVERSATIONS_UPSERT_CHANNEL,
    async (_event, request: ChatConversationsUpsertRequest): Promise<ChatConversationsUpsertResponse> => {
      conversationIndex.upsertMany(request)
      notifyConversationIndexChanged()
      return { ok: true }
    },
  )
}
