import * as React from 'react'

import type {
  BrowserTabAttachmentDescriptor,
  BrowserTabContext,
  ChatAttachment,
  ChatMessageMetadata,
  MentionContextDescriptor,
} from '@inspector/contracts'
import type { SendMessageOptions } from '@inspector/chat-core'
import type { BrowserShellChatContextPayload } from '@shared/chat/contracts'

import { maybeGenerateConversationTitle } from '@renderer/features/chat/services/chat-title-service'
import {
  materializeImageAttachmentsForSend,
  stripTransientAttachmentData,
  type BrowserShellImageAttachment,
} from '@renderer/features/chat/input/browser-shell-image-attachments'
import {
  descriptorToTabAttachment,
  extractMentionContextsFromJSON,
  partitionMentionContexts,
} from '@renderer/features/chat/input/browser-shell-mention-context'
import { buildPageReferencesForSend } from '@renderer/features/chat/input/browser-shell-page-references'
import { useLatestRef } from '@renderer/shared/hooks/use-latest-ref'

import type { ActiveConversationIdentity } from '../../context/chat-conversations-context'
import { buildAttachmentNote } from '../../components/chat-surface.helpers'
import type { BrowserShellChatEditorHandle } from '../types'
import type {
  BrowserShellPreflightBodyPatch,
  useBrowserShellChatSession,
} from './use-browser-shell-chat-session'

export type { BrowserShellChatEditorHandle } from '../types'

type Session = ReturnType<typeof useBrowserShellChatSession>

interface UseChatSendOptions {
  session: Pick<Session, 'sendMessage' | 'sendMessageWithPreflight' | 'steerMessage' | 'isStreaming'>
  activeConversation: ActiveConversationIdentity
  chatContext: BrowserShellChatContextPayload
  pendingSeed: string | null
  imageAttachments: BrowserShellImageAttachment[]
  clearAttachments: () => void
  persistInput: (value: string) => void
  updateConversationLabel: (scopeId: string, conversationId: string, label: string) => void
  editorRef: React.RefObject<BrowserShellChatEditorHandle | null>
  dismissCurrentTabAttachment?: (conversationId: string) => void
  getImplicitCurrentBrowserTab?: () => BrowserTabContext | null | undefined
  hasVisibleCurrentTabAttachment?: () => boolean
  clearEditorContent?: () => void
  prepareSend?: (request: PrepareSendRequest) => Promise<BrowserShellPreflightBodyPatch | void>
}

/**
 * Bundles the four send variants into a single hook so the surface
 * doesn't have to chain 4 nested `useCallback`s with shared deps:
 *
 *   - `handleSendText(text, mentionContexts?)` — the lowest-level send,
 *     materializes attachments, generates a title on the first send,
 *     clears the composer.
 *   - `handleSend()` — submit the composer's current value.
 *   - `handleSendWithContent({ text, html })` — pulls mention contexts
 *     out of the TipTap editor's current JSON before delegating.
 *   - `handleSendSeed(seed)` — fire-and-forget for the pending-seed
 *     dispatcher (no await).
 *
 * The whole options bag is parked in a `useLatestRef` so the four
 * returned callbacks have stable identity across renders. Without this
 * the dependency array would be 12 entries deep and downstream
 * `useMemo` calls that read these handlers would invalidate on every
 * keystroke.
 */
interface SendTextOptions {
  /**
   * TipTap-serialized HTML for the composer's content. When present, the
   * user-message bubble re-renders chip nodes (mentions, etc.) via its
   * read-only `<TipTapEditor htmlValue=...>` path. Without this the
   * bubble falls back to plain text and the `@`-mention chip flattens
   * to its label.
   */
  htmlContent?: string
  imageAttachments?: ChatAttachment[]
}

export interface PreparedChatSend {
  text: string
  displayText: string
  metadata?: ChatMessageMetadata
  body: NonNullable<SendMessageOptions['body']>
  usedImplicitCurrentTab?: boolean
}

interface PrepareSendRequest {
  text: string
}

function preparedRuntimeMetadata(
  chatContext: BrowserShellChatContextPayload,
): Pick<ChatMessageMetadata, 'provider' | 'model'> {
  return {
    provider: chatContext.runtime.provider,
    model: chatContext.runtime.model,
  }
}

export function useChatSend(options: UseChatSendOptions): {
  prepareSendText: (
    text: string,
    mentionContexts?: MentionContextDescriptor[],
    sendOptions?: SendTextOptions,
  ) => Promise<PreparedChatSend | null>
  prepareSendWithContent: (content: { text: string; html: string }) => Promise<PreparedChatSend | null>
  handleSendPrepared: (prepared: PreparedChatSend) => Promise<boolean>
  handleSteerPrepared: (prepared: PreparedChatSend) => Promise<boolean>
  handleSendText: (
    text: string,
    mentionContexts?: MentionContextDescriptor[],
    sendOptions?: SendTextOptions,
  ) => Promise<void>
  handleSend: (input: string) => Promise<void>
  handleSendWithContent: (content: { text: string; html: string }) => Promise<void>
  handleSteerWithContent: (content: { text: string; html: string }) => Promise<boolean>
  handleSendSeed: (
    seed: string,
    mentionContexts?: MentionContextDescriptor[],
    htmlContent?: string,
    imageAttachments?: ChatAttachment[],
  ) => void
} {
  const optionsRef = useLatestRef(options)

  const prepareSendText = React.useCallback(
    async (
      text: string,
      mentionContexts: MentionContextDescriptor[] = [],
      sendOptions: SendTextOptions = {},
    ): Promise<PreparedChatSend | null> => {
      const opts = optionsRef.current
      const {
        imageAttachments,
      } = opts

      const trimmed = text.trim()
      const seededAttachmentsWithData = (sendOptions.imageAttachments ?? []).filter(
        (attachment): attachment is ChatAttachment & { dataUrl: string } =>
          typeof attachment.dataUrl === 'string' && attachment.dataUrl.length > 0,
      )
      if (!trimmed && imageAttachments.length === 0 && seededAttachmentsWithData.length === 0) return null

      const storedAttachmentsWithData = await materializeImageAttachmentsForSend(imageAttachments)
      const attachmentsWithData = [...storedAttachmentsWithData, ...seededAttachmentsWithData]

      const attachmentMetadata = stripTransientAttachmentData(attachmentsWithData)
      const attachmentNote = buildAttachmentNote(attachmentMetadata)
      const combinedMessage = [trimmed, attachmentNote].filter(Boolean).join('\n\n')
      if (!combinedMessage) return null

      const { tabMentions } = partitionMentionContexts(mentionContexts)
      const tabAttachments = tabMentions
        .map((mention) =>
          descriptorToTabAttachment(mention, {
            // Synthetic tab mentions embed their member ids on the mention
            // node; this fallback is only for older chips without that data.
            expandGroup: () => [],
          }),
        )
        .filter(
          (attachment): attachment is BrowserTabAttachmentDescriptor =>
            attachment !== null && attachment.tabIds.length > 0,
        )
      const implicitCurrentBrowserTab = opts.getImplicitCurrentBrowserTab
        ? opts.getImplicitCurrentBrowserTab()
        : opts.chatContext.currentBrowserTab
      const { pageReferences, usedImplicitCurrentTab } = buildPageReferencesForSend({
        tabAttachments,
        currentBrowserTab: implicitCurrentBrowserTab ?? undefined,
      })

      const trimmedHtmlContent = sendOptions.htmlContent?.trim() || undefined
      const messageMetadata = (attachmentMetadata.length > 0 || trimmedHtmlContent || pageReferences.length > 0)
        ? {
            ...(attachmentMetadata.length > 0 ? { imageAttachments: attachmentMetadata } : {}),
            ...(trimmedHtmlContent ? { htmlContent: trimmedHtmlContent } : {}),
            ...(pageReferences.length > 0 ? { pageReferences } : {}),
          }
        : undefined

      return {
        text: combinedMessage,
        displayText: trimmed || attachmentNote || 'Attachment',
        metadata: messageMetadata,
        body: {
          ...(mentionContexts.length > 0 ? { mentionContexts } : {}),
          ...(tabAttachments.length > 0 ? { tabAttachments } : {}),
          ...(attachmentsWithData.length > 0 ? { imageAttachments: attachmentsWithData } : {}),
        },
        usedImplicitCurrentTab,
      }
    },
    [optionsRef],
  )

  const getMentionContexts = React.useCallback((): MentionContextDescriptor[] => {
    try {
      return extractMentionContextsFromJSON(optionsRef.current.editorRef.current?.getJSON())
    } catch {
      return []
    }
  }, [optionsRef])

  const prepareSendWithContent = React.useCallback(
    async (content: { text: string; html: string }) => {
      return prepareSendText(content.text, getMentionContexts(), { htmlContent: content.html })
    },
    [getMentionContexts, prepareSendText],
  )

  const handleSendPrepared = React.useCallback(
    async (prepared: PreparedChatSend): Promise<boolean> => {
      const opts = optionsRef.current
      const {
        session: { sendMessage, sendMessageWithPreflight, isStreaming },
        activeConversation,
        chatContext,
        pendingSeed,
        prepareSend,
        updateConversationLabel,
      } = opts
      if (isStreaming) return false

      void maybeGenerateConversationTitle({
        conversationId: activeConversation.conversation.id,
        currentLabel: activeConversation.conversation.label,
        context: chatContext,
        pendingSeed,
        userMessage: prepared.text,
        onTitle: (title) => {
          updateConversationLabel(
            activeConversation.scopeId,
            activeConversation.conversation.id,
            title,
          )
        },
      })

      const input = {
        text: prepared.text,
        metadata: {
          ...prepared.metadata,
          ...preparedRuntimeMetadata(chatContext),
        },
      }
      const shouldDismissCurrentTabAttachment =
        prepared.usedImplicitCurrentTab || opts.hasVisibleCurrentTabAttachment?.()
      if (shouldDismissCurrentTabAttachment) {
        opts.dismissCurrentTabAttachment?.(activeConversation.conversation.id)
      }
      if (prepareSend) {
        await sendMessageWithPreflight(input, {
          body: prepared.body,
          resolveBodyAfterPreflight: () => prepareSend({ text: prepared.text }),
        })
      } else {
        await sendMessage(input, { body: prepared.body })
      }
      return true
    },
    [optionsRef],
  )

  const handleSteerPrepared = React.useCallback(
    async (prepared: PreparedChatSend): Promise<boolean> => {
      const opts = optionsRef.current
      const {
        session: { steerMessage },
      } = opts

      const shouldDismissCurrentTabAttachment =
        prepared.usedImplicitCurrentTab || opts.hasVisibleCurrentTabAttachment?.()
      const steered = await steerMessage(
        {
          text: prepared.text,
          metadata: {
            ...prepared.metadata,
            ...preparedRuntimeMetadata(opts.chatContext),
            delivery: 'steer',
          },
        },
        {
          body: prepared.body,
        },
      )
      if (steered && shouldDismissCurrentTabAttachment) {
        opts.dismissCurrentTabAttachment?.(opts.activeConversation.conversation.id)
      }
      return steered
    },
    [optionsRef],
  )

  const handleSendText = React.useCallback(
    async (
      text: string,
      mentionContexts: MentionContextDescriptor[] = [],
      sendOptions: SendTextOptions = {},
    ) => {
      const opts = optionsRef.current
      const {
        session: { isStreaming },
        clearAttachments,
        clearEditorContent,
        persistInput,
      } = opts
      if (isStreaming) return

      const prepared = await prepareSendText(text, mentionContexts, sendOptions)
      if (!prepared) return

      persistInput('')
      clearEditorContent?.()
      clearAttachments()
      await handleSendPrepared(prepared)
    },
    [handleSendPrepared, optionsRef, prepareSendText],
  )

  const handleSend = React.useCallback(
    async (input: string) => {
      await handleSendText(input)
    },
    [handleSendText],
  )

  const handleSendWithContent = React.useCallback(
    async (content: { text: string; html: string }) => {
      await handleSendText(content.text, getMentionContexts(), { htmlContent: content.html })
    },
    [getMentionContexts, handleSendText],
  )

  const handleSteerWithContent = React.useCallback(
    async (content: { text: string; html: string }) => {
      const opts = optionsRef.current
      const prepared = await prepareSendWithContent(content)
      if (!prepared) return false

      const steered = await handleSteerPrepared(prepared)
      if (steered) {
        opts.persistInput('')
        opts.clearEditorContent?.()
        opts.clearAttachments()
      }
      return steered
    },
    [handleSteerPrepared, optionsRef, prepareSendWithContent],
  )

  const handleSendSeed = React.useCallback(
    (
      seed: string,
      mentionContexts: MentionContextDescriptor[] = [],
      htmlContent?: string,
      imageAttachments?: ChatAttachment[],
    ) => {
      void handleSendText(seed, mentionContexts, { htmlContent, imageAttachments })
    },
    [handleSendText],
  )

  return {
    prepareSendText,
    prepareSendWithContent,
    handleSendPrepared,
    handleSteerPrepared,
    handleSendText,
    handleSend,
    handleSendWithContent,
    handleSteerWithContent,
    handleSendSeed,
  }
}
