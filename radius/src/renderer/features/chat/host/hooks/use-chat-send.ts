import * as React from 'react'

import type {
  BrowserChatPageAttachmentSnapshot,
  BrowserPageAttachmentDescriptor,
  BrowserTabAttachmentDescriptor,
  ChatAttachment,
  ChatMessage,
  ChatMessageMetadata,
  MentionContextDescriptor,
} from '@inspector/contracts'
import type {
  ChatInputEditorContent,
  ChatInputModelSelection,
  PageReferenceLike,
} from '@inspector/chat-ui'
import type { SendMessageOptions } from '@inspector/chat-core'
import type {
  BrowserShellChatContextPayload,
  BrowserShellRuntimeSelection,
} from '@shared/chat/contracts'

import { maybeGenerateConversationTitle } from '@renderer/features/chat/services/chat-title-service'
import {
  materializeImageAttachmentsForSend,
  persistImageAttachmentDataUrls,
  stripTransientAttachmentData,
  type BrowserShellImageAttachment,
} from '@renderer/features/chat/input/browser-shell-image-attachments'
import {
  descriptorToTabAttachment,
  extractMentionContextsFromJSON,
  partitionMentionContexts,
} from '@renderer/features/chat/input/browser-shell-mention-context'
import { useLatestRef } from '@renderer/shared/hooks/use-latest-ref'
import { debugHarnessSelection } from '@renderer/features/chat/debug/harness-selection-debug-log'
import { warnChatSend } from '@renderer/features/chat/debug/chat-send-debug-log'
import { BrowserShellStreamingSessionService } from '@renderer/features/chat/host/browser-shell-streaming-session'
import {
  buildChatQuoteContext,
  type ChatSurfaceQuoteAttachment,
} from '@renderer/features/chat/host/chat-surface-quote-attachments'
import {
  resolveBrowserShellRuntimeSelectionForModelSelection,
} from '@renderer/features/chat/runtime/browser-shell-runtime-providers'
import { chatSteerBlockReason } from '@renderer/features/chat/host/chat-steer-policy'

import type { ActiveConversationIdentity } from '../../context/chat-conversations-context'
import type { BrowserShellChatConversationLabelUpdateOptions } from '../../context/chat-conversations-state'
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
  quoteAttachments?: readonly ChatSurfaceQuoteAttachment[]
  pageReferences?: PageReferenceLike[]
  clearAttachments: () => void
  clearQuoteAttachments?: () => void
  clearPageAttachments?: () => void
  persistInput: (value: string) => void
  resolveAttachedChatPages?: (pageReferences: readonly PageReferenceLike[]) => BrowserChatPageAttachmentSnapshot[]
  updateConversationLabel: (
    scopeId: string,
    conversationId: string,
    label: string,
    options?: BrowserShellChatConversationLabelUpdateOptions,
  ) => void
  beginConversationTurn: (
    scopeId: string,
    conversationId: string,
    selection: BrowserShellRuntimeSelection,
  ) => void
  editorRef: React.RefObject<BrowserShellChatEditorHandle | null>
  clearEditorContent?: () => void
  prepareSend?: (request: PrepareSendRequest) => Promise<BrowserShellPreflightBodyPatch | void>
  /**
   * Pre-submit gate for interactive composer sends (e.g. the stale-resume
   * warning). Resolving true means the send was held — the composer is left
   * untouched and the gate's own UI re-dispatches or drops the prepared send.
   */
  preSendGate?: (prepared: PreparedChatSend) => Promise<boolean>
  /**
   * The composer's current draft version. Read when a composer send starts,
   * before anything is awaited, and carried on the prepared send so a gate
   * that holds it can later tell whether the composer still holds that draft.
   */
  draftVersion?: () => number | undefined
}

/**
 * Bundles the four send variants into a single hook so the surface
 * doesn't have to chain 4 nested `useCallback`s with shared deps:
 *
 *   - `handleSendText(text, mentionContexts?)` — the lowest-level send,
 *     materializes attachments, generates a title on the first send,
 *     clears the composer.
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
  attachments?: ChatAttachment[]
  /** @deprecated Prefer `attachments`; retained for seeded image sends. */
  imageAttachments?: ChatAttachment[]
  pageReferences?: PageReferenceLike[]
  modelSelection?: ChatInputModelSelection
}

export interface PreparedChatSend {
  /** The composer's draft version when this send started; see `draftVersion`. */
  draftVersion?: number
  text: string
  displayText: string
  metadata?: ChatMessageMetadata
  runtime?: BrowserShellRuntimeSelection
  body: NonNullable<SendMessageOptions<ChatMessage>['body']>
}

interface PrepareSendRequest {
  text: string
}

function preparedRuntimeMetadata(
  chatContext: BrowserShellChatContextPayload,
  runtime: BrowserShellRuntimeSelection = chatContext.runtime,
): Pick<ChatMessageMetadata, 'provider' | 'model'> {
  return {
    provider: runtime.provider,
    model: runtime.model,
  }
}

function pageReferenceFromTabMention(mention: MentionContextDescriptor): PageReferenceLike | null {
  const label = mention.label?.trim() || mention.url?.trim()
  if (!label) return null
  return {
    id: mention.tabId ?? mention.id ?? `${mention.path}:${label}`,
    path: mention.path,
    label,
    ...(mention.url ? { url: mention.url } : {}),
    ...(mention.favicon ? { favicon: mention.favicon } : {}),
  }
}

function dedupePageReferences(references: readonly PageReferenceLike[]): PageReferenceLike[] {
  const seen = new Set<string>()
  const result: PageReferenceLike[] = []
  for (const reference of references) {
    const key = `${reference.path}:${reference.id}:${reference.url ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    result.push(reference)
  }
  return result
}

function tabIdFromPageReference(reference: PageReferenceLike): string | undefined {
  if (reference.id.startsWith('tab:')) return reference.id
  return undefined
}

function attachedPageFromReference(
  reference: PageReferenceLike,
): BrowserPageAttachmentDescriptor | null {
  const label = reference.label?.trim() || reference.url?.trim()
  if (!label) return null
  const tabId = tabIdFromPageReference(reference)
  return {
    id: reference.id,
    path: reference.path,
    label,
    ...(reference.url ? { url: reference.url } : {}),
    ...(reference.favicon ? { favicon: reference.favicon } : {}),
    ...(tabId ? { tabId } : {}),
    source: reference.path === 'browser-tab' ? 'implicit-current-page' : 'manual',
  }
}

export function useChatSend(options: UseChatSendOptions): {
  prepareSendText: (
    text: string,
    mentionContexts?: MentionContextDescriptor[],
    sendOptions?: SendTextOptions,
  ) => Promise<PreparedChatSend | null>
  prepareSendWithContent: (content: ChatInputEditorContent) => Promise<PreparedChatSend | null>
  handleSendPrepared: (prepared: PreparedChatSend) => Promise<boolean>
  handleSteerPrepared: (prepared: PreparedChatSend) => Promise<boolean>
  handleSendText: (
    text: string,
    mentionContexts?: MentionContextDescriptor[],
    sendOptions?: SendTextOptions,
  ) => Promise<void>
  handleSendWithContent: (content: ChatInputEditorContent) => Promise<void>
  handleSteerWithContent: (content: ChatInputEditorContent) => Promise<boolean>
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
        chatContext,
        imageAttachments,
        quoteAttachments = [],
        pageReferences: currentPageReferences = [],
      } = opts
      const runtime = resolveBrowserShellRuntimeSelectionForModelSelection({
        runtime: chatContext.runtime,
        selection: sendOptions.modelSelection,
      })

      const trimmed = text.trim()
      const seededAttachmentsWithData = await persistImageAttachmentDataUrls(
        sendOptions.attachments ?? sendOptions.imageAttachments ?? [],
      )
      if (
        !trimmed
        && imageAttachments.length === 0
        && seededAttachmentsWithData.length === 0
        && quoteAttachments.length === 0
      ) return null

      const storedAttachmentsWithData = await materializeImageAttachmentsForSend(imageAttachments)
      const attachmentsWithData = [...storedAttachmentsWithData, ...seededAttachmentsWithData]

      const attachmentMetadata = stripTransientAttachmentData(attachmentsWithData)
      const imageAttachmentMetadata = attachmentMetadata.filter((attachment) =>
        attachment.attachmentKind === 'image' || attachment.mimeType?.startsWith('image/'),
      )
      const imageAttachmentsWithData = attachmentsWithData.filter((attachment) =>
        attachment.attachmentKind === 'image' || attachment.mimeType?.startsWith('image/'),
      )
      const attachmentNote = buildAttachmentNote(attachmentMetadata)
      const quoteContext = buildChatQuoteContext(quoteAttachments)
      const combinedMessage = [trimmed, attachmentNote, quoteContext].filter(Boolean).join('\n\n')
      if (!combinedMessage) return null

      const { tabMentions } = partitionMentionContexts(mentionContexts)
      const pageReferences = dedupePageReferences([
        ...(sendOptions.pageReferences ?? currentPageReferences),
        ...tabMentions
          .map(pageReferenceFromTabMention)
          .filter((reference): reference is PageReferenceLike => reference !== null),
      ])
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
      const attachedPages = pageReferences
        .map(attachedPageFromReference)
        .filter((attachment): attachment is BrowserPageAttachmentDescriptor => attachment !== null)
      const attachedChatPages = opts.resolveAttachedChatPages?.(pageReferences) ?? []

      const trimmedHtmlContent = sendOptions.htmlContent?.trim() || undefined
      const messageMetadata = (
        attachmentMetadata.length > 0
        || quoteAttachments.length > 0
        || pageReferences.length > 0
        || trimmedHtmlContent
      )
        ? {
            ...(attachmentMetadata.length > 0 ? { attachments: attachmentMetadata } : {}),
            ...(imageAttachmentMetadata.length > 0 ? { imageAttachments: imageAttachmentMetadata } : {}),
            ...(quoteAttachments.length > 0 ? { quoteAttachments: [...quoteAttachments] } : {}),
            ...(pageReferences.length > 0 ? { pageReferences } : {}),
            ...(trimmedHtmlContent ? { htmlContent: trimmedHtmlContent } : {}),
          }
        : undefined

      return {
        text: combinedMessage,
        displayText: trimmed || attachmentNote || (quoteContext ? 'Quote' : 'Attachment'),
        metadata: messageMetadata,
        runtime,
        body: {
          model: runtime.model,
          provider: runtime.provider,
          credentialSource: runtime.credentialSource,
          intelligenceLevel: runtime.intelligenceLevel,
          speed: runtime.speed,
          agentExecutionMode: runtime.agentExecutionMode,
          ...(mentionContexts.length > 0 ? { mentionContexts } : {}),
          ...(attachedPages.length > 0 ? { attachedPages } : {}),
          ...(attachedChatPages.length > 0 ? { attachedChatPages } : {}),
          ...(tabAttachments.length > 0 ? { tabAttachments } : {}),
          ...(attachmentsWithData.length > 0 ? { attachments: attachmentsWithData } : {}),
          ...(imageAttachmentsWithData.length > 0 ? { imageAttachments: imageAttachmentsWithData } : {}),
        },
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
    async (content: ChatInputEditorContent) => {
      return prepareSendText(content.text, getMentionContexts(), {
        htmlContent: content.html,
        modelSelection: content.modelSelection,
      })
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
        imageAttachments,
        pageReferences,
        prepareSend,
        updateConversationLabel,
        beginConversationTurn,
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
            { source: 'radius-generated', replacePolicy: 'if-generic' },
          )
        },
      })

      const stampedRuntime = prepared.runtime ?? chatContext.runtime
      const input = {
        text: prepared.text,
        metadata: {
          ...prepared.metadata,
          ...preparedRuntimeMetadata(chatContext, stampedRuntime),
        },
      }
      debugHarnessSelection('chat-send:runtime-stamped', {
        conversationId: activeConversation.conversation.id,
        sessionId: chatContext.identity.sessionId,
        scopeId: chatContext.identity.scopeId,
        provider: stampedRuntime.provider,
        model: stampedRuntime.model,
        credentialSource: stampedRuntime.credentialSource ?? null,
        chatMode: stampedRuntime.chatMode ?? 'agent',
        revision: stampedRuntime.revision ?? null,
        textLength: prepared.text.length,
        imageAttachmentCount: imageAttachments.length,
        pageReferenceCount: pageReferences?.length ?? 0,
        hasPrepareSend: Boolean(prepareSend),
      })
      beginConversationTurn(
        activeConversation.scopeId,
        activeConversation.conversation.id,
        stampedRuntime,
      )
      const sendStartedAtMs = Date.now()
      if (prepareSend) {
        await sendMessageWithPreflight(input, {
          body: prepared.body,
          resolveBodyAfterPreflight: () => prepareSend({ text: prepared.text }),
        })
      } else {
        await sendMessage(input, { body: prepared.body })
      }
      // Post-send invariant: a resolved send must leave the transcript ending
      // on agent output (the assistant message is only created once real
      // chunks arrive). Ending on the just-sent user message is the field
      // signature of "my message shows but nothing responded" — a turn that
      // died without events, delivery that never reached this renderer, or a
      // send that raced into a dying turn. A user stop before first output
      // also lands here (elapsedMs disambiguates).
      const messagesAfterSend = BrowserShellStreamingSessionService.getMessages(
        chatContext.identity.scopeId,
        chatContext.identity.sessionId,
      )
      const lastMessage = messagesAfterSend[messagesAfterSend.length - 1]
      if (!lastMessage || lastMessage.role === 'user') {
        warnChatSend('chat-send:completed-without-agent-output', {
          scopeId: chatContext.identity.scopeId,
          sessionId: chatContext.identity.sessionId,
          conversationId: activeConversation.conversation.id,
          provider: stampedRuntime.provider,
          model: stampedRuntime.model,
          messageCount: messagesAfterSend.length,
          lastMessageRole: lastMessage?.role ?? null,
          textLength: prepared.text.length,
          elapsedMs: Date.now() - sendStartedAtMs,
        })
      }
      return true
    },
    [optionsRef],
  )

  const handleSteerPrepared = React.useCallback(
    async (prepared: PreparedChatSend): Promise<boolean> => {
      // Explicit context still needs normal-turn preparation. Files travel
      // through the steer service as references without changing permissions.
      if (chatSteerBlockReason(prepared.body)) return false
      const opts = optionsRef.current
      const {
        session: { steerMessage },
      } = opts

      const steered = await steerMessage(
        {
          text: prepared.text,
          metadata: {
            ...prepared.metadata,
            ...preparedRuntimeMetadata(opts.chatContext, prepared.runtime ?? opts.chatContext.runtime),
            delivery: 'steer',
          },
        },
        {
          body: prepared.body,
        },
      )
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
        clearQuoteAttachments,
        clearEditorContent,
        clearPageAttachments,
        persistInput,
      } = opts
      if (isStreaming) return

      // Preparing waits on attachment reads; this is the draft being sent.
      const draftVersion = opts.draftVersion?.()
      const prepared = await prepareSendText(text, mentionContexts, sendOptions)
      if (!prepared) return
      if (draftVersion !== undefined) prepared.draftVersion = draftVersion

      // Held by a pre-submit gate (composer untouched); its card takes over.
      if (opts.preSendGate && await opts.preSendGate(prepared).catch(() => false)) return

      persistInput('')
      clearEditorContent?.()
      clearAttachments()
      clearQuoteAttachments?.()
      clearPageAttachments?.()
      await handleSendPrepared(prepared)
    },
    [handleSendPrepared, optionsRef, prepareSendText],
  )

  const handleSendWithContent = React.useCallback(
    async (content: ChatInputEditorContent) => {
      await handleSendText(content.text, getMentionContexts(), {
        htmlContent: content.html,
        modelSelection: content.modelSelection,
      })
    },
    [getMentionContexts, handleSendText],
  )

  const handleSteerWithContent = React.useCallback(
    async (content: ChatInputEditorContent) => {
      const opts = optionsRef.current
      const prepared = await prepareSendWithContent(content)
      if (!prepared) return false

      const steered = await handleSteerPrepared(prepared)
      if (steered) {
        opts.persistInput('')
        opts.clearEditorContent?.()
        opts.clearAttachments()
        opts.clearQuoteAttachments?.()
        opts.clearPageAttachments?.()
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
    handleSendWithContent,
    handleSteerWithContent,
    handleSendSeed,
  }
}
