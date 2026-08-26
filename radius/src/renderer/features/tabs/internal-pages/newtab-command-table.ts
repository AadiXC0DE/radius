/**
 * Pure helpers for the message-handler and hash-command tables consumed by
 * `createNewtabCommandHandlers`. Centralising them lets the dispatcher table
 * stay declarative and gives the dedupe + handled-set bookkeeping a single
 * tested code path.
 *
 * Lives in its own (alias-free) module so the helpers can be unit tested
 * without dragging the `@shared/*` resolver into `node --test`.
 */

import {
  parseNewtabStartChatRuntime,
  type NewtabStartChatRuntime,
} from '../../../../shared/internal-pages/newtab-commands.ts'
import type {
  BrowserTabAttachmentDescriptor,
  ChatAttachment,
  ChatQuoteAttachment,
  MentionContextDescriptor,
} from '@inspector/contracts'

export interface DedupeWindowState {
  lastInternalPageMessage: { key: string; at: number } | null
}

export interface HandledUrlsState {
  handledCommandUrls: Set<string>
}

/**
 * Suppress duplicate internal-page messages within `windowMs`. Mirrors the
 * inline closure that previously lived in `createNewtabCommandHandlers` and
 * is shared by every channel handler so identical replays from the typed
 * bridge + the URL fallback don't fire twice.
 */
export function shouldSkipDuplicateMessage(
  state: DedupeWindowState,
  channel: string,
  payload: unknown,
  now: number = Date.now(),
  windowMs: number = 500,
): boolean {
  const key = `${channel}:${JSON.stringify(payload)}`
  const previous = state.lastInternalPageMessage
  state.lastInternalPageMessage = { key, at: now }
  return previous?.key === key && now - previous.at < windowMs
}

/**
 * Coerce a possibly-unknown JSON payload into the runtime override carried
 * by start-chat events. Rejects any candidate that doesn't carry a non-empty
 * provider AND model string. The optional `permissionMode` is forwarded
 * verbatim when it parses as one of the supported enum values; unknown
 * values are dropped so the chat host falls back to its own default.
 *
 * Validation lives in {@link parseNewtabStartChatRuntime} so the typed
 * IPC bridge (here) and the hash-URL fallback parser
 * (`shared/internal-pages/newtab-commands.ts`) can never drift apart.
 */
export function extractRuntimeFromPayload(
  payload: unknown,
): NewtabStartChatRuntime | undefined {
  if (!payload || typeof payload !== 'object') return undefined
  const candidate = (payload as { runtime?: unknown }).runtime
  if (!candidate || typeof candidate !== 'object') return undefined
  const provider = (candidate as { provider?: unknown }).provider
  const model = (candidate as { model?: unknown }).model
  const credentialSource = (candidate as { credentialSource?: unknown }).credentialSource
  const intelligenceLevel = (candidate as { intelligenceLevel?: unknown }).intelligenceLevel
  const speed = (candidate as { speed?: unknown }).speed
  const permissionMode = (candidate as { permissionMode?: unknown }).permissionMode
  const chatMode = (candidate as { chatMode?: unknown }).chatMode
  if (typeof provider !== 'string' || typeof model !== 'string') return undefined
  if (credentialSource !== undefined && typeof credentialSource !== 'string') return undefined
  if (intelligenceLevel !== undefined && typeof intelligenceLevel !== 'string') return undefined
  if (speed !== undefined && typeof speed !== 'string') return undefined
  if (permissionMode !== undefined && typeof permissionMode !== 'string') return undefined
  if (chatMode !== undefined && typeof chatMode !== 'string') return undefined
  return (
    parseNewtabStartChatRuntime({
      provider,
      model,
      credentialSource,
      intelligenceLevel,
      speed,
      permissionMode,
      chatMode,
    }) ?? undefined
  )
}

export function extractMentionContextsFromPayload(
  payload: unknown,
): MentionContextDescriptor[] | undefined {
  if (!payload || typeof payload !== 'object') return undefined
  const mentionContexts = (payload as { mentionContexts?: unknown }).mentionContexts
  if (!Array.isArray(mentionContexts)) return undefined

  const valid = mentionContexts.filter((item): item is MentionContextDescriptor => {
    if (!item || typeof item !== 'object') return false
    const candidate = item as Partial<MentionContextDescriptor>
    return typeof candidate.path === 'string' && candidate.path.length > 0
  })

  return valid.length > 0 ? valid : undefined
}

export function extractHtmlContentFromPayload(payload: unknown): string | undefined {
  if (!payload || typeof payload !== 'object') return undefined
  const htmlContent = (payload as { htmlContent?: unknown }).htmlContent
  if (typeof htmlContent !== 'string') return undefined
  const trimmed = htmlContent.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

export function extractClientMessageIdFromPayload(payload: unknown): string | undefined {
  if (!payload || typeof payload !== 'object') return undefined
  const clientMessageId = (payload as { clientMessageId?: unknown }).clientMessageId
  if (typeof clientMessageId !== 'string') return undefined
  const trimmed = clientMessageId.trim()
  return trimmed || undefined
}

export function extractDisplayTextFromPayload(payload: unknown): string | undefined {
  if (!payload || typeof payload !== 'object') return undefined
  const displayText = (payload as { displayText?: unknown }).displayText
  if (typeof displayText !== 'string') return undefined
  const trimmed = displayText.trim()
  return trimmed || undefined
}

export function extractQuoteAttachmentsFromPayload(
  payload: unknown,
): ChatQuoteAttachment[] | undefined {
  if (!payload || typeof payload !== 'object') return undefined
  const quoteAttachments = (payload as { quoteAttachments?: unknown }).quoteAttachments
  if (!Array.isArray(quoteAttachments)) return undefined
  const valid = quoteAttachments.flatMap((item): ChatQuoteAttachment[] => {
    if (!item || typeof item !== 'object') return []
    const candidate = item as Partial<ChatQuoteAttachment>
    return typeof candidate.id === 'string' && typeof candidate.text === 'string'
      ? [{ id: candidate.id, text: candidate.text }]
      : []
  })
  return valid.length > 0 ? valid : undefined
}

export function extractTabAttachmentsFromPayload(
  payload: unknown,
): BrowserTabAttachmentDescriptor[] | undefined {
  if (!payload || typeof payload !== 'object') return undefined
  const tabAttachments = (payload as { tabAttachments?: unknown }).tabAttachments
  if (!Array.isArray(tabAttachments)) return undefined
  const valid = tabAttachments.filter((item): item is BrowserTabAttachmentDescriptor => {
    if (!item || typeof item !== 'object') return false
    const candidate = item as Partial<BrowserTabAttachmentDescriptor>
    return (
      (candidate.kind === 'browser-tab' || candidate.kind === 'tab-group' || candidate.kind === 'all-tabs')
      && Array.isArray(candidate.tabIds)
      && candidate.tabIds.every((tabId) => typeof tabId === 'string' && tabId.length > 0)
    )
  })
  return valid.length > 0 ? valid : undefined
}

/**
 * Shape check for `ChatAttachment` values crossing the internal-page
 * message boundary (untrusted, structured-cloned payloads).
 */
export function isChatAttachmentPayload(item: unknown): item is ChatAttachment {
  if (!item || typeof item !== 'object') return false
  const candidate = item as Partial<ChatAttachment>
  return (
    typeof candidate.originalName === 'string'
    && candidate.originalName.length > 0
    && (candidate.id === undefined || typeof candidate.id === 'string')
    && (candidate.absolutePath === undefined || typeof candidate.absolutePath === 'string')
    && (candidate.relativePath === undefined || typeof candidate.relativePath === 'string')
    && (candidate.mimeType === undefined || typeof candidate.mimeType === 'string')
    && (candidate.size === undefined || typeof candidate.size === 'number')
    && (candidate.createdAt === undefined || typeof candidate.createdAt === 'number')
    && (candidate.thumbnailDataUrl === undefined || typeof candidate.thumbnailDataUrl === 'string')
    && (candidate.dataUrl === undefined || typeof candidate.dataUrl === 'string')
  )
}

export function extractImageAttachmentsFromPayload(payload: unknown): ChatAttachment[] | undefined {
  if (!payload || typeof payload !== 'object') return undefined
  const imageAttachments = (payload as { imageAttachments?: unknown }).imageAttachments
  if (!Array.isArray(imageAttachments)) return undefined

  const valid = imageAttachments.filter(isChatAttachmentPayload)
  return valid.length > 0 ? valid : undefined
}

/**
 * Mark a hash-command URL as handled so subsequent `observeStateUrl` ticks
 * for the same URL no-op. Returns `true` when the URL was already handled
 * (caller should short-circuit), `false` when it was added fresh.
 */
export function markUrlHandledOnce(
  state: HandledUrlsState,
  rawUrl: string,
): boolean {
  if (state.handledCommandUrls.has(rawUrl)) return true
  state.handledCommandUrls.add(rawUrl)
  return false
}
