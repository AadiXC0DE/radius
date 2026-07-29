import type { ChatAttachment } from '@inspector/contracts'
import type { ResubmitMessageRequest } from '@inspector/chat-ui'

/**
 * Prefer the generic attachment collection emitted by the shared message
 * editor, while retaining compatibility with older image-only payloads.
 */
export function resolveResubmitAttachments(
  payload: Pick<ResubmitMessageRequest, 'body' | 'metadata'>,
): ChatAttachment[] | undefined {
  return payload.body.attachments
    ?? payload.metadata?.attachments
    ?? payload.body.imageAttachments
    ?? payload.metadata?.imageAttachments
}
