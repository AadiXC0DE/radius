import type { MessageInput, SendMessageOptions } from '@inspector/chat-core'
import type {
  BrowserTabAttachmentDescriptor,
  ChatMessage,
  ChatMessageMetadata,
  MentionContextDescriptor,
} from '@inspector/contracts'
import type { ResubmitMessageRequest } from '@inspector/chat-ui'

import {
  descriptorToTabAttachment,
  partitionMentionContexts,
} from '../../input/browser-shell-mention-context'

function resubmitMentionContext(
  mention: MentionContextDescriptor,
): MentionContextDescriptor & { embeddedTabIds?: string } {
  const embeddedTabIds = (mention as { embeddedTabIds?: string }).embeddedTabIds
  return {
    path: mention.path,
    ...(mention.kind ? { kind: mention.kind } : {}),
    ...(mention.id ? { id: mention.id } : {}),
    ...(mention.tabId ? { tabId: mention.tabId } : {}),
    ...(mention.label ? { label: mention.label } : {}),
    ...(mention.startLine != null ? { startLine: mention.startLine } : {}),
    ...(mention.endLine != null ? { endLine: mention.endLine } : {}),
    ...(mention.url ? { url: mention.url } : {}),
    ...(mention.favicon ? { favicon: mention.favicon } : {}),
    ...(mention.tabContexts?.length ? { tabContexts: mention.tabContexts } : {}),
    ...(embeddedTabIds ? { embeddedTabIds } : {}),
  }
}

function tabAttachmentsFromMentionContexts(
  mentionContexts: readonly MentionContextDescriptor[],
): BrowserTabAttachmentDescriptor[] {
  return partitionMentionContexts(mentionContexts).tabMentions
    .map((mention) => descriptorToTabAttachment(mention))
    .filter(
      (attachment): attachment is BrowserTabAttachmentDescriptor =>
        attachment !== null && attachment.tabIds.length > 0,
    )
}

/**
 * Rebuild the `SendMessageOptions` body for a re-submission flow from
 * the request payload assembled by the shared `<UserMessage>` editor
 * popover.
 *
 * Only forwards the bits the chat backend actually consumes:
 *   - `mentionContexts` shaped down to the tab/file fields the prompt path consumes,
 *   - derived tab attachment descriptors for browser-tab mentions,
 *   - generic `attachments` plus legacy image-only attachments.
 */
export function buildResubmitSendOptions(body: ResubmitMessageRequest['body']): SendMessageOptions<ChatMessage> {
  const mentionContexts = body.mentionContexts?.map(resubmitMentionContext) ?? []
  const tabAttachments = tabAttachmentsFromMentionContexts(mentionContexts)

  return {
    body: {
      ...(mentionContexts.length > 0 ? { mentionContexts } : {}),
      ...(tabAttachments.length > 0 ? { tabAttachments } : {}),
      ...(body.attachments ? { attachments: body.attachments } : {}),
      ...(body.imageAttachments ? { imageAttachments: body.imageAttachments } : {}),
    },
  }
}

export function buildResubmitMessageInput({
  combinedMessage,
  metadata,
}: Pick<ResubmitMessageRequest, 'combinedMessage' | 'metadata'>): MessageInput<ChatMessageMetadata> {
  const messageMetadata: ChatMessageMetadata | undefined = metadata
    ? {
        ...(metadata.htmlContent ? { htmlContent: metadata.htmlContent } : {}),
        ...(metadata.attachments
          ? { attachments: metadata.attachments }
          : {}),
        ...(metadata.imageAttachments
          ? { imageAttachments: metadata.imageAttachments }
          : {}),
        ...(metadata.quoteAttachments
          ? { quoteAttachments: metadata.quoteAttachments }
          : {}),
        ...(metadata.pageReferences?.length
          ? { pageReferences: metadata.pageReferences }
          : {}),
      }
    : undefined

  return {
    text: combinedMessage,
    ...(messageMetadata && Object.keys(messageMetadata).length > 0
      ? { metadata: messageMetadata }
      : {}),
  }
}

/**
 * Truncate the given message snapshot at `index` (exclusive) and push
 * the result through `setMessages`. Used by re-submission flows that
 * need to drop the failed user turn and any in-flight assistant reply
 * before re-sending.
 */
export function truncateMessagesAt<TMessage>(
  setMessages: (messages: TMessage[]) => void,
  snapshot: TMessage[],
  index: number,
): void {
  setMessages(snapshot.slice(0, index))
}
