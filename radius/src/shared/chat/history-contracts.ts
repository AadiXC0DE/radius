import type { ChatMessage, PersistedChatSession } from '@inspector/contracts'

export const CHAT_HISTORY_LOAD_CHANNEL = 'browser-shell:chat-history:load'
export const CHAT_HISTORY_SAVE_CHANNEL = 'browser-shell:chat-history:save'
export const CHAT_CONVERSATIONS_UPSERT_CHANNEL = 'browser-shell:chat-conversations:upsert'
export const CHAT_CONVERSATION_LOOKUP_CHANNEL = 'browser-shell:chat-conversations:lookup'
export const CHAT_CONVERSATION_OPEN_FROM_HISTORY_EVENT = 'browser-shell:chat-conversation:open-from-history'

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

export type BrowserShellChatConversationWorkspaceKind =
  | 'project'
  | 'scratch'
  | 'no-project'
  | 'unknown'

export type BrowserShellChatConversationIndexEntry = {
  conversationId: string
  sessionId: string
  scopeId: string
  persistenceRootPath: string
  label: string
  preview?: string
  createdAt: number
  updatedAt: number
  lastUsedAt: number
  lastMessageAt?: number
  workspaceKind: BrowserShellChatConversationWorkspaceKind
  projectId?: string
  projectPath?: string
  projectLabel?: string
  profileId?: string
  archived?: boolean
}

export type ChatConversationsUpsertRequest = {
  conversations: BrowserShellChatConversationIndexEntry[]
}

export type ChatConversationsUpsertResponse = {
  ok: boolean
}

export type ChatConversationOpenFromHistoryRequest = BrowserShellChatConversationIndexEntry

export type ChatConversationLookupRequest = { conversationId: string }
