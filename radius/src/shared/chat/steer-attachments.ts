import type { ChatAttachment } from '@inspector/contracts'
import { classifyChatAttachmentKind, isImageAttachmentKind } from './attachment-kinds'

type AttachmentBody = {
  attachments?: readonly ChatAttachment[]
  imageAttachments?: readonly ChatAttachment[]
}

/** Both names are used by normal sends; keep the complete payload once. */
export function chatSteerAttachments(body: AttachmentBody | undefined): ChatAttachment[] {
  const merged = new Map<string, ChatAttachment>()
  for (const attachment of [...(body?.imageAttachments ?? []), ...(body?.attachments ?? [])]) {
    const key = attachment.id ?? attachment.materializedPath ?? attachment.absolutePath
      ?? attachment.dataUrl ?? `${attachment.originalName}:${attachment.size ?? ''}:${attachment.createdAt ?? ''}`
    const previous = merged.get(key)
    // Metadata-only copies must not erase bytes or paths supplied by the other
    // alias. The generalized attachment wins for fields it actually supplies.
    merged.set(key, previous ? {
      ...previous,
      ...Object.fromEntries(Object.entries(attachment).filter(([, value]) => value !== undefined)),
    } : attachment)
  }
  return [...merged.values()]
}

export function isChatSteerImage(attachment: ChatAttachment): boolean {
  return isImageAttachmentKind(classifyChatAttachmentKind(attachment), attachment.mimeType)
}

export function chatSteerFileAttachments(body: AttachmentBody | undefined): ChatAttachment[] {
  return chatSteerAttachments(body).filter((attachment) => !isChatSteerImage(attachment))
}
