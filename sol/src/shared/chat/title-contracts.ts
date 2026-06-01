export const CHAT_TITLE_GENERATE_CHANNEL = 'browser-shell:chat-title:generate'

export type GenerateChatTitleRequest = {
  userMessage: string
  maxLength?: number
}

export type GenerateChatTitleResponse = {
  title: string | null
  error?: string
}
