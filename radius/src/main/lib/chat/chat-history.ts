import { BrowserWindow, ipcMain } from 'electron'
import { getProfileWindowManager } from '@main/features/profiles/window-manager/profile-window-manager'

import {
  CHAT_CONVERSATIONS_UPSERT_CHANNEL,
  CHAT_CONVERSATION_LOOKUP_CHANNEL,
  CHAT_HISTORY_LOAD_CHANNEL,
  CHAT_HISTORY_SAVE_CHANNEL,
  type BrowserShellPersistedChatSession,
  type ChatConversationsUpsertRequest,
  type ChatConversationsUpsertResponse,
  type ChatHistoryLoadRequest,
  type ChatHistorySaveRequest,
  type ChatConversationLookupRequest,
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

  ipcMain.handle(CHAT_CONVERSATION_LOOKUP_CHANNEL, (event, request: ChatConversationLookupRequest) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    const profileId = window && getProfileWindowManager().getWindowProfileId(window.id)
    if (!profileId || typeof request?.conversationId !== 'string') return null
    const entry = conversationIndex.getByConversationId(request.conversationId)
    if (!entry || (entry.profileId && entry.profileId !== profileId)) return null
    // Legacy no-project entries can carry their profile only in the scope.
    if (!entry.profileId && entry.scopeId.startsWith('no-project:')
      && !entry.scopeId.startsWith(`no-project:${profileId}:`)) return null
    return entry
  })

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
