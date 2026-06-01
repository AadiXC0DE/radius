import type { SendMessageOptions } from '@inspector/chat-core'
import type { ResubmitMessageRequest } from '@inspector/chat-ui/UserMessage'

/**
 * Rebuild the `SendMessageOptions` body for a re-submission flow from
 * the request payload assembled by the shared `<UserMessage>` editor
 * popover.
 *
 * Only forwards the bits the chat backend actually consumes:
 *   - `mentionContexts` shaped down to the path/label/line-range tuple,
 *   - `imageAttachments` passed through verbatim.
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
      ...(body.imageAttachments ? { imageAttachments: body.imageAttachments } : {}),
    },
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
