import type { SendMessageOptions } from '@inspector/chat-core'
import type { ResubmitMessageRequest } from '@inspector/chat-ui/UserMessage'

/**
 * Rebuild the `SendMessageOptions` body for a re-submission flow from
 * the request payload assembled by the shared `<UserMessage>` editor
 * popover.
 *
 * Only forwards the bits the chat backend actually consumes:
 *   - `mentionContexts` shaped down to the path/label/line-range tuple,
 *   - generic `attachments` plus legacy image-only attachments.
 */
export function buildResubmitSendOptions(body: ResubmitMessageRequest['body']): SendMessageOptions {
  return {
    body: {
      ...(body.mentionContexts
        ? {
            mentionContexts: body.mentionContexts.map((mention) => ({
              path: mention.path,
              label: mention.label,
              startLine: mention.startLine,
              endLine: mention.endLine,
            })),
          }
        : {}),
      ...(body.attachments ? { attachments: body.attachments } : {}),
      ...(body.imageAttachments ? { imageAttachments: body.imageAttachments } : {}),
    },
  }
}
