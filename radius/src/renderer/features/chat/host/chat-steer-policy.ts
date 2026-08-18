import type { ChatAttachment } from '@inspector/contracts'

/**
 * Native active-turn steering is deliberately narrower than a normal send.
 * Every bundled steer-capable harness accepts text and image blocks, but none
 * can safely add newly-materialized files, mentions, or page snapshots to an
 * already-running turn. Those payloads must remain queued for the next turn.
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
  const attachments = [
    ...(body.attachments ?? []),
    ...(body.imageAttachments ?? []),
  ]
  if (attachments.some((attachment) => !isNativeSteerImageAttachment(attachment))) {
    return 'non-image attachments require a new turn'
  }
  if (body.mentionContexts?.length) return 'mentions require a new turn'
  if (body.attachedPages?.length) return 'attached pages require a new turn'
  if (body.attachedChatPages?.length) return 'attached chats require a new turn'
  if (body.tabAttachments?.length) return 'attached tabs require a new turn'
  return null
}

export function nativeSteerImageAttachments(body: ChatSteerBodyLike | undefined): ChatAttachment[] {
  if (!body) return []
  const candidates = [
    ...(body.imageAttachments ?? []),
    ...(body.attachments ?? []),
  ]
  const seen = new Set<string>()
  const images: ChatAttachment[] = []
  for (const attachment of candidates) {
    if (!isNativeSteerImageAttachment(attachment)) continue
    const key = attachment.id
      ?? attachment.dataUrl
      ?? `${attachment.originalName}:${attachment.size ?? ''}:${attachment.createdAt ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    images.push(attachment)
  }
  return images
}
