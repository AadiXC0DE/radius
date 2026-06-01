import { channel, defineInternalPage } from '@shared/internal-pages/define'
import type { ChatMessage, MentionContextDescriptor } from '@inspector/contracts'
import type {
  BrowserShellChatContextPayload,
  BrowserShellRuntimeSelection,
} from '@shared/chat/contracts'

export interface ChatPageRouteSnapshot {
  chatId: string | null
  exists: boolean
  label?: string
}

export interface ChatPageConversationSnapshot {
  id: string
  scopeId: string
  browserTabId: number
  label: string
  createdAt: number
  lastUsedAt: number
  lastMessageAt?: number
  projectId?: string
  workspace?: {
    kind: 'project' | 'scratch'
    cwdPath?: string
    projectId?: string
    scratchId?: string
  }
}

export interface ChatPageSessionSnapshot {
  isStreaming: boolean
  faviconStatus?: 'streaming' | 'done' | null
  errorMessage?: string | null
  messageCount?: number
  messages?: ChatMessage[]
}

export interface ChatPageSeedSnapshot {
  prompt: string
  mentionContexts?: MentionContextDescriptor[]
  htmlContent?: string
}

export interface ChatPageComposerSnapshot {
  draft: string
  pendingSeed?: ChatPageSeedSnapshot
}

export interface ChatPageSnapshot {
  route: ChatPageRouteSnapshot
  conversation?: ChatPageConversationSnapshot
  context?: BrowserShellChatContextPayload
  runtime?: BrowserShellRuntimeSelection
  session?: ChatPageSessionSnapshot
  composer?: ChatPageComposerSnapshot
}

export type ChatPageCommand =
  | { type: 'ready'; chatId: string | null }
  | { type: 'open-side-panel'; chatId: string }
  | {
      type: 'send'
      chatId: string
      clientMessageId?: string
      text: string
      htmlContent?: string
      mentionContexts?: MentionContextDescriptor[]
    }
  | {
      type: 'steer'
      chatId: string
      clientMessageId?: string
      text: string
      htmlContent?: string
      mentionContexts?: MentionContextDescriptor[]
    }
  | { type: 'cancel'; chatId: string }
  | { type: 'continue'; chatId: string }
  | { type: 'update-runtime'; chatId: string; runtime: Partial<BrowserShellRuntimeSelection> }
  | { type: 'set-draft'; chatId: string; value: string }
  | { type: 'pick-files'; chatId: string }
  | { type: 'open-settings'; section?: 'chat' | string }

export const CHAT_PAGE = defineInternalPage({
  scheme: 'browser-shell',
  pattern: '/chat',
  outputDir: 'chat',
  pageMessages: {
    'chat:command': channel<ChatPageCommand>(),
  },
  hostMessages: {
    'chat:snapshot': channel<ChatPageSnapshot>(),
  },
})

export type ChatPage = typeof CHAT_PAGE
