/**
 * Remembers which page content a conversation's model has already been given.
 *
 * A page attached to a chat is resolved on every turn, but its text only has
 * to reach the model once. Sending the same 4,000 tokens with each message
 * fills the conversation with copies and buries the turns between them. So a
 * page is sent in full the first time, and afterwards the prompt names it and
 * says it is unchanged, until its content changes or the turn that carried it
 * is no longer part of the conversation.
 *
 * Memory only. Losing it (a restart) costs one repeat, never a missing page.
 */

import type { ChatMessage, ResolvedAttachmentContent } from '@inspector/contracts'

interface ProvidedPage {
  /** Identifies the content that was sent. */
  signature: string
  /** The user message whose turn carried it. */
  messageId: string
  /** The agent runtime that received it. Another runtime keeps its own history. */
  runtime: string
}

const MAX_CONVERSATIONS = 200
const MAX_PAGES_PER_CONVERSATION = 64

const providedByConversation = new Map<string, Map<string, ProvidedPage>>()

function hash(text: string): string {
  let h = 5381
  for (let i = 0; i < text.length; i += 1) {
    h = ((h << 5) + h + text.charCodeAt(i)) | 0
  }
  return (h >>> 0).toString(16)
}

function pageKey(attachment: ResolvedAttachmentContent): string {
  return `${attachment.descriptor.tabId ?? ''}|${attachment.canonicalUrl}`
}

function signatureOf(attachment: ResolvedAttachmentContent): string {
  const content = attachment.contentMarkdown
  return `${attachment.title}|${content.length}|${hash(content)}`
}

export interface TabContextTurn {
  conversationId: string
  /** The agent runtime answering this turn (`claude-code`, `codex`, …). */
  runtime?: string
  /** Messages of this turn; the last user message is the one being sent. */
  messages: readonly Pick<ChatMessage, 'id' | 'role'>[]
  /** The whole conversation when the turn carries it separately. */
  historyMessages?: readonly Pick<ChatMessage, 'id' | 'role'>[]
}

export interface ProvidedTabContextPlan {
  /** The attachments, with the ones the model already has marked. */
  attachments: ResolvedAttachmentContent[]
  /**
   * Record that this turn's content reached the model. Call it once the turn
   * has completed; a turn that failed is not something to refer back to.
   */
  commit: () => void
}

/**
 * Decide, for each resolved attachment, whether the model already has it.
 * It does when the same content was committed by an earlier turn of the same
 * agent runtime whose user message is still in the conversation: an edited or
 * regenerated turn takes its page content with it, a runtime the conversation
 * was switched to never saw it, and in both cases the page is sent again.
 */
export function planProvidedTabContext(
  turn: TabContextTurn,
  resolved: readonly ResolvedAttachmentContent[],
): ProvidedTabContextPlan {
  const currentMessageId = [...turn.messages].reverse().find((message) => message.role === 'user')?.id
  if (!turn.conversationId || !currentMessageId) {
    return { attachments: [...resolved], commit: () => undefined }
  }
  const earlierMessageIds = new Set<string>()
  for (const message of turn.historyMessages ?? turn.messages) {
    if (message.role === 'user' && message.id !== currentMessageId) earlierMessageIds.add(message.id)
  }
  const runtime = turn.runtime ?? ''
  const provided = providedByConversation.get(turn.conversationId)
  const sending: Array<{ key: string; signature: string }> = []
  const attachments = resolved.map((attachment) => {
    if (attachment.error || !attachment.contentMarkdown.trim()) return attachment
    const key = pageKey(attachment)
    const signature = signatureOf(attachment)
    const earlier = provided?.get(key)
    if (
      earlier
      && earlier.signature === signature
      && earlier.runtime === runtime
      && earlierMessageIds.has(earlier.messageId)
    ) {
      return { ...attachment, alreadyProvided: true }
    }
    sending.push({ key, signature })
    return attachment
  })
  return {
    attachments,
    commit: () => {
      if (sending.length === 0) return
      let pages = providedByConversation.get(turn.conversationId)
      if (!pages) {
        pages = new Map()
        providedByConversation.set(turn.conversationId, pages)
        while (providedByConversation.size > MAX_CONVERSATIONS) {
          const oldest = providedByConversation.keys().next().value
          if (oldest === undefined) break
          providedByConversation.delete(oldest)
        }
      }
      for (const { key, signature } of sending) {
        pages.delete(key)
        pages.set(key, { signature, messageId: currentMessageId, runtime })
      }
      while (pages.size > MAX_PAGES_PER_CONVERSATION) {
        const oldest = pages.keys().next().value
        if (oldest === undefined) break
        pages.delete(oldest)
      }
    },
  }
}

/**
 * Forget what a conversation (or every conversation) was given. Used when the
 * model's copy of the history can no longer be trusted to contain it: after a
 * compaction, or when agent sessions are reset.
 */
export function forgetProvidedTabContext(conversationId?: string): void {
  if (conversationId === undefined) providedByConversation.clear()
  else providedByConversation.delete(conversationId)
}
