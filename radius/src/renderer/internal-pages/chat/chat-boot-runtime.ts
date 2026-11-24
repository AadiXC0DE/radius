import type { ChatRuntimePresentation } from '@shared/chat/chat-runtime-presentation-memory'

/**
 * The chat-specific runtime `boot.ts` painted for the route this document
 * opened on: the one its host sent in the URL, or the one this chat last
 * presented. `chatId` is null for a new chat that has no conversation yet.
 */
export interface ChatBootRuntime {
  chatId: string | null
  runtime: ChatRuntimePresentation
}

export function readChatBootRuntime(): ChatBootRuntime | null {
  if (typeof window === 'undefined') return null
  return (window as Window & { __radiusChatBootRuntime?: ChatBootRuntime }).__radiusChatBootRuntime ?? null
}
