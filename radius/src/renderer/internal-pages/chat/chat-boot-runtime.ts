import type { ChatRuntimePresentation } from '@shared/chat/chat-runtime-presentation-memory'

/** The remembered runtime `boot.ts` painted for the chat this document opened on. */
export interface ChatBootRuntime {
  chatId: string
  runtime: ChatRuntimePresentation
}

export function readChatBootRuntime(): ChatBootRuntime | null {
  if (typeof window === 'undefined') return null
  return (window as Window & { __radiusChatBootRuntime?: ChatBootRuntime }).__radiusChatBootRuntime ?? null
}
