import type { BrowserShellChatContextPayload } from '@shared/chat/contracts'

export type GenerateTitleOptions = {
  userMessage: string
  maxLength?: number
  context: BrowserShellChatContextPayload
}

export type GenerateTitleResult = {
  title: string | null
  error?: string
}

export type ChatTitleUpdateListener = (sessionId: string, title: string) => void

export type MaybeGenerateConversationTitleOptions = {
  conversationId: string
  currentLabel: string
  context: BrowserShellChatContextPayload
  pendingSeed?: string | null
  userMessage: string
  onTitle: (title: string) => void
}

class BrowserShellChatTitleService {
  private listeners = new Set<ChatTitleUpdateListener>()
  private generatedTitles = new Map<string, string>()
  private pendingGenerations = new Set<string>()

  subscribe(listener: ChatTitleUpdateListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getTitle(sessionId: string): string | null {
    return this.generatedTitles.get(sessionId) ?? null
  }

  isGenerating(sessionId: string): boolean {
    return this.pendingGenerations.has(sessionId)
  }

  clearTitle(sessionId: string): void {
    this.generatedTitles.delete(sessionId)
  }

  async generateTitle(sessionId: string, options: GenerateTitleOptions): Promise<GenerateTitleResult> {
    if (this.generatedTitles.has(sessionId) || this.pendingGenerations.has(sessionId)) {
      return { title: this.generatedTitles.get(sessionId) ?? null }
    }

    this.pendingGenerations.add(sessionId)
    try {
      const result = await window.browserShell.generateChatTitle({
        userMessage: options.userMessage,
        maxLength: options.maxLength,
        context: options.context,
      })
      if (result.title) {
        this.generatedTitles.set(sessionId, result.title)
        this.notify(sessionId, result.title)
      }
      return result
    } catch (error) {
      return { title: null, error: error instanceof Error ? error.message : String(error) }
    } finally {
      this.pendingGenerations.delete(sessionId)
    }
  }

  private notify(sessionId: string, title: string): void {
    for (const listener of this.listeners) {
      listener(sessionId, title)
    }
  }
}

export const browserShellChatTitleService = new BrowserShellChatTitleService()

export async function maybeGenerateConversationTitle({
  conversationId,
  currentLabel,
  context,
  pendingSeed,
  userMessage,
  onTitle,
}: MaybeGenerateConversationTitleOptions): Promise<void> {
  const firstUserMessage = userMessage.trim()
  if (!firstUserMessage) return
  const genericLabels = new Set(['New Chat', 'New chat', 'Chat', firstUserMessage, pendingSeed?.trim()].filter(Boolean))
  const isGenerating = browserShellChatTitleService.isGenerating(conversationId)
  const cachedTitle = browserShellChatTitleService.getTitle(conversationId)
  const genericContainsCurrent = genericLabels.has(currentLabel)
  if (isGenerating) return
  if (cachedTitle) return
  if (!genericContainsCurrent) return

  const result = await browserShellChatTitleService.generateTitle(conversationId, {
    userMessage: firstUserMessage,
    context,
  })
  if (result.title) {
    onTitle(result.title)
  }
}
