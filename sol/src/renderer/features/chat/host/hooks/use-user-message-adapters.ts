import * as React from 'react'

import type { ChatInputModelOption } from '@inspector/chat-ui'
import type { ResubmitMessageRequest } from '@inspector/chat-ui/UserMessage'

import {
  isRuntimeProvider,
  modelsForProvider,
} from '@renderer/features/chat/runtime/browser-shell-runtime-providers'

import { TRANSPARENT_IMAGE_PLACEHOLDER } from '../../components/chat-surface.helpers'
import type { useBrowserShellChatSession } from './use-browser-shell-chat-session'

type Session = ReturnType<typeof useBrowserShellChatSession>

export interface UserMessageAdapters {
  /** Map a provider id to the model options that provider exposes. */
  onProviderChange: (provider: string) => ChatInputModelOption[]
  /** Forward a re-submission payload through the bound chat session. */
  onResubmitMessage: (payload: ResubmitMessageRequest) => Promise<void>
  /** Resolve a preview URL for an attachment, with a transparent fallback. */
  resolveAttachmentUrl: (attachment: { id: string; absolutePath?: string; dataUrl?: string }) => string
}

/**
 * Bundle the three adapters the shared `<UserMessage>` editor popover
 * consumes (provider→models map, resubmit handler, attachment URL
 * resolver) into a single object so the chat surface doesn't have to
 * keep three sibling `useCallback`s in sync.
 *
 * The chat surface hands this `adapters` object directly to the
 * `<BrowserShellUserMessage>` renderer.
 */
export function useUserMessageAdapters({
  session,
  modelOptions,
  messageAttachmentPreviewUrls,
}: {
  session: Pick<Session, 'resubmitMessage'>
  modelOptions: ChatInputModelOption[]
  messageAttachmentPreviewUrls: Map<string, string>
}): UserMessageAdapters {
  const resubmitMessageRef = React.useRef(session.resubmitMessage)
  resubmitMessageRef.current = session.resubmitMessage

  const onProviderChange = React.useCallback(
    (provider: string) =>
      isRuntimeProvider(provider) ? modelsForProvider(provider) : modelOptions,
    [modelOptions],
  )

  const onResubmitMessage = React.useCallback(
    async (payload: ResubmitMessageRequest) => {
      await resubmitMessageRef.current(payload)
    },
    [],
  )

  const resolveAttachmentUrl = React.useCallback(
    (attachment: { id: string; absolutePath?: string; dataUrl?: string }) => {
      if (attachment.id && messageAttachmentPreviewUrls.has(attachment.id)) {
        return messageAttachmentPreviewUrls.get(attachment.id) ?? TRANSPARENT_IMAGE_PLACEHOLDER
      }
      return attachment.dataUrl ?? attachment.absolutePath ?? TRANSPARENT_IMAGE_PLACEHOLDER
    },
    [messageAttachmentPreviewUrls],
  )

  return React.useMemo<UserMessageAdapters>(
    () => ({ onProviderChange, onResubmitMessage, resolveAttachmentUrl }),
    [onProviderChange, onResubmitMessage, resolveAttachmentUrl],
  )
}
