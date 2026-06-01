import { ipcMain } from 'electron'

import {
  CHAT_HISTORY_LOAD_CHANNEL,
  CHAT_HISTORY_SAVE_CHANNEL,
  type BrowserShellPersistedChatSession,
  type ChatHistoryLoadRequest,
  type ChatHistorySaveRequest,
} from '@shared/chat/history-contracts'

import { SqliteChatHistoryStore } from './chat-history-store.ts'

export { SqliteChatHistoryStore } from './chat-history-store.ts'

export function registerChatHistoryHandlers(store = new SqliteChatHistoryStore()): void {
  ipcMain.handle(CHAT_HISTORY_LOAD_CHANNEL, async (_event, request: ChatHistoryLoadRequest) => {
    return await store.load(request) as BrowserShellPersistedChatSession
  })

  ipcMain.handle(CHAT_HISTORY_SAVE_CHANNEL, async (_event, request: ChatHistorySaveRequest) => {
    await store.save(request)
  })
}
