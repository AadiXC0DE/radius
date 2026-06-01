import type { ChatAttachment } from '@inspector/contracts'

import type { ExistingAttachmentEntry } from './UserMessage.types'

export const mapExistingAttachments = (
  source?: ChatAttachment[],
): ExistingAttachmentEntry[] =>
  (source ?? []).map((attachment, index) => ({
    ...attachment,
    id:
      attachment.id ??
      `${attachment.absolutePath ?? attachment.originalName}-${index}`,
  }))
