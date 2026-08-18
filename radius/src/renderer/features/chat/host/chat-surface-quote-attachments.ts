import type {
  ChatInputAttachmentItem,
  ChatInputAttachmentsFeature,
} from '@inspector/chat-ui'
import type { BrowserShellChatQuoteAttachment } from '@shared/chat/contracts'

const MAX_QUOTE_TEXT_LENGTH = 20_000
const MAX_PENDING_QUOTES_PER_SURFACE = 10

export type ChatSurfaceQuoteAttachment = BrowserShellChatQuoteAttachment

type QuoteAttachmentListener = (attachment: ChatSurfaceQuoteAttachment) => void

const pendingQuotesBySurfaceId = new Map<string, ChatSurfaceQuoteAttachment[]>()
const listenersBySurfaceId = new Map<string, Set<QuoteAttachmentListener>>()
let nextQuoteId = 0

function normalizeQuoteText(text: string): string {
  return text.trim().slice(0, MAX_QUOTE_TEXT_LENGTH)
}

export function createChatSurfaceQuoteAttachment(text: string): ChatSurfaceQuoteAttachment | null {
  const normalizedText = normalizeQuoteText(text)
  if (!normalizedText) return null
  return {
    id: `selected-text-quote-${++nextQuoteId}`,
    text: normalizedText,
  }
}

export function enqueueChatSurfaceQuoteAttachment(surfaceId: string, text: string): void {
  const normalizedSurfaceId = surfaceId.trim()
  const attachment = createChatSurfaceQuoteAttachment(text)
  if (!normalizedSurfaceId || !attachment) return

  const listeners = listenersBySurfaceId.get(normalizedSurfaceId)
  if (listeners?.size) {
    for (const listener of listeners) listener(attachment)
    return
  }

  const pending = pendingQuotesBySurfaceId.get(normalizedSurfaceId) ?? []
  pending.push(attachment)
  if (pending.length > MAX_PENDING_QUOTES_PER_SURFACE) {
    pending.splice(0, pending.length - MAX_PENDING_QUOTES_PER_SURFACE)
  }
  pendingQuotesBySurfaceId.set(normalizedSurfaceId, pending)
}

export function subscribeToChatSurfaceQuoteAttachments(
  surfaceId: string,
  listener: QuoteAttachmentListener,
): () => void {
  const normalizedSurfaceId = surfaceId.trim()
  if (!normalizedSurfaceId) return () => {}
  const listeners = listenersBySurfaceId.get(normalizedSurfaceId) ?? new Set()
  listeners.add(listener)
  listenersBySurfaceId.set(normalizedSurfaceId, listeners)

  const pending = pendingQuotesBySurfaceId.get(normalizedSurfaceId)
  if (pending?.length) {
    pendingQuotesBySurfaceId.delete(normalizedSurfaceId)
    for (const attachment of pending) listener(attachment)
  }

  return () => {
    const currentListeners = listenersBySurfaceId.get(normalizedSurfaceId)
    currentListeners?.delete(listener)
    if (currentListeners?.size === 0) listenersBySurfaceId.delete(normalizedSurfaceId)
  }
}

export function mergeQuoteAttachmentsIntoFeature(
  baseFeature: ChatInputAttachmentsFeature | false,
  quotes: readonly ChatSurfaceQuoteAttachment[],
  onRemoveQuote: (id: string) => void,
): ChatInputAttachmentsFeature | false {
  if (quotes.length === 0) return baseFeature
  const quoteIds = new Set(quotes.map((quote) => quote.id))
  const quoteItems: ChatInputAttachmentItem[] = quotes.map((quote) => ({
    id: quote.id,
    kind: 'quote',
    title: quote.text,
    countsForSubmit: true,
  }))
  return {
    ...(baseFeature || {}),
    items: [...quoteItems, ...(baseFeature ? baseFeature.items : [])],
    onRemove: (id) => {
      if (quoteIds.has(id)) {
        onRemoveQuote(id)
        return
      }
      if (baseFeature) baseFeature.onRemove?.(id)
    },
  }
}

export function buildChatQuoteContext(
  quotes: readonly ChatSurfaceQuoteAttachment[],
): string {
  return quotes
    .map((quote) => `<selected_text_context>\n${quote.text}\n</selected_text_context>`)
    .join('\n\n')
}

export function resetChatSurfaceQuoteAttachmentsForTests(): void {
  pendingQuotesBySurfaceId.clear()
  listenersBySurfaceId.clear()
  nextQuoteId = 0
}
