import type { ChatAttachment } from '@inspector/contracts'
import { chatSteerAttachments, isChatSteerImage } from '@shared/chat/steer-attachments'

/**
 * Files travel as prepared references through the normal text steer channel.
 * Explicit mentions and page snapshots still require normal-turn preparation.
 */
export interface ChatSteerBodyLike {
  attachments?: readonly ChatAttachment[]
  imageAttachments?: readonly ChatAttachment[]
  mentionContexts?: readonly unknown[]
  attachedPages?: readonly unknown[]
  attachedChatPages?: readonly unknown[]
  tabAttachments?: readonly unknown[]
}

export function isNativeSteerImageAttachment(attachment: ChatAttachment): boolean {
  if (attachment.attachmentKind && attachment.attachmentKind !== 'image') return false
  if (attachment.mimeType && !attachment.mimeType.toLowerCase().startsWith('image/')) return false
  const match = typeof attachment.dataUrl === 'string'
    ? /^data:([^;,]+);base64,(.+)$/s.exec(attachment.dataUrl)
    : null
  return Boolean(match?.[1]?.toLowerCase().startsWith('image/'))
}

export function chatSteerBlockReason(body: ChatSteerBodyLike | undefined): string | null {
  if (!body) return null
  if (chatSteerAttachments(body).some((attachment) =>
    isChatSteerImage(attachment) && !isNativeSteerImageAttachment(attachment))) {
    return 'Image is not ready.'
  }
  if (body.mentionContexts?.length) return 'mentions require a new turn'
  if (body.attachedPages?.length) return 'attached pages require a new turn'
  if (body.attachedChatPages?.length) return 'attached chats require a new turn'
  if (body.tabAttachments?.length) return 'attached tabs require a new turn'
  return null
}

export function nativeSteerImageAttachments(body: ChatSteerBodyLike | undefined): ChatAttachment[] {
  if (!body) return []
  return chatSteerAttachments(body).filter(isNativeSteerImageAttachment)
}
