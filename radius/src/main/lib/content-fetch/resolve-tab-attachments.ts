/**
 * Bridge that turns the `tabAttachments` descriptor list (shipped from the
 * renderer in `chatStart.body.tabAttachments`) into resolved
 * `ResolvedAttachmentContent` entries via the `ContentFetchController`.
 *
 * Called by the chat turn service before a turn is handed to its agent
 * runner (Claude Code, Codex, Cursor, Pi), so the `[Tab Context]` block each
 * runner adds to the message has actual page content (and not just
 * descriptors).
 *
 * Errors are non-fatal: a failed attachment surfaces as an entry with
 * `error.code` set so the user sees *which* tab failed.
 */

import type {
  BrowserPageAttachmentDescriptor,
  BrowserTabAttachmentDescriptor,
  ResolvedAttachmentContent,
} from '@inspector/contracts'
import type { BrowserShellChatStartRequest } from '../../../shared/chat/contracts.ts'
import {
  ContentFetchError,
} from '../../../shared/content-fetch/content-fetch-models.ts'
import { fetchTabAttachment } from './content-fetch-controller.ts'
import { tabContextDebugLog } from './debug-log.ts'
import { getSourcesController } from './conversation-sources-registry.ts'
import { forgetProvidedTabContext, planProvidedTabContext } from './provided-tab-context.ts'

export interface ResolveTabAttachmentsOptions {
  /** Profile / browsing-session id used for cache scoping. */
  partition?: string
  /** Hard ceiling per attachment, in ms. */
  timeoutMs?: number
  /** When set, every successful resolution registers a citation source. */
  conversationId?: string
}


/**
 * Build the descriptor list a runner should hand to `resolveTabAttachments`.
 *
 * Behavior:
 *  - If the user @-mentioned any tabs, those explicit descriptors win
 *    (even if they don't include the currently focused tab — explicit
 *    choice trumps implicit defaults).
 *  - Otherwise, if the chat request carries an `currentBrowserTab` /
 *    `browserUrl` (the renderer strips these when the page-attachment
 *    card is dismissed), synthesize a single browser-tab descriptor
 *    for it so the agent gets the active page's content for free —
 *    same way prefetched URL-chips already work.
 *  - Internal pages (radius://, chrome://, about:, etc.) are
 *    skipped because the generic extractor emits noise for them.
 */
export function getEffectiveTabAttachmentDescriptors(
  explicit: readonly BrowserTabAttachmentDescriptor[] | undefined,
  attachedPages: readonly BrowserPageAttachmentDescriptor[] | undefined,
  currentBrowserTab: { tabId: string; title: string; url: string } | undefined,
  browserUrl: string | undefined,
): BrowserTabAttachmentDescriptor[] {
  if (explicit && explicit.length > 0) return [...explicit]

  const attachedDescriptors = getWebDescriptorsFromAttachedPages(attachedPages)
  if (attachedDescriptors.length > 0) return attachedDescriptors

  // Renderer strips `currentBrowserTab`/`browserUrl` on dismissal — if
  // we still see a value here, the user has not opted out of implicit
  // attachment for this conversation.
  const candidate = currentBrowserTab ?? (browserUrl
    ? { tabId: '', title: 'Active browser tab', url: browserUrl }
    : null)
  if (!candidate) return []
  if (!candidate.url) return []
  // Only auto-attach real web pages. Internal/chrome/about URLs would
  // produce empty or noisy markdown via the generic extractor and
  // confuse the agent's [Tab Context] block.
  let proto: string
  try {
    proto = new URL(candidate.url).protocol
  } catch {
    return []
  }
  if (proto !== 'http:' && proto !== 'https:') return []

  return [
    {
      kind: 'browser-tab',
      tabId: candidate.tabId || `tab:${candidate.url}`,
      tabIds: [candidate.tabId || `tab:${candidate.url}`],
      url: candidate.url,
      title: candidate.title,
    },
  ]
}

function isWebPageUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false
  try {
    const protocol = new URL(rawUrl).protocol
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

function normalizeAttachedPageTabId(page: BrowserPageAttachmentDescriptor): string {
  if (page.tabId?.trim()) return page.tabId.trim()
  if (page.id?.trim()) return page.id.trim()
  return `tab:${page.url}`
}

function getWebDescriptorsFromAttachedPages(
  attachedPages: readonly BrowserPageAttachmentDescriptor[] | undefined,
): BrowserTabAttachmentDescriptor[] {
  if (!attachedPages?.length) return []
  const seen = new Set<string>()
  const descriptors: BrowserTabAttachmentDescriptor[] = []
  for (const page of attachedPages) {
    const url = page.url?.trim()
    if (!url || !isWebPageUrl(url)) continue
    const tabId = normalizeAttachedPageTabId(page)
    const key = `${tabId}:${url}`
    if (seen.has(key)) continue
    seen.add(key)
    descriptors.push({
      kind: 'browser-tab',
      tabId,
      tabIds: [tabId],
      url,
      title: page.label,
      label: page.label,
      favicon: page.favicon,
    })
  }
  return descriptors
}

export async function resolveTabAttachments(
  descriptors: readonly BrowserTabAttachmentDescriptor[],
  options: ResolveTabAttachmentsOptions = {},
): Promise<ResolvedAttachmentContent[]> {
  if (!descriptors || descriptors.length === 0) return []

  const flat: BrowserTabAttachmentDescriptor[] = []
  for (const d of descriptors) {
    if (d.kind === 'browser-tab' && d.tabId && d.url) {
      flat.push({ ...d, partition: d.partition ?? options.partition })
    } else if (d.kind === 'tab-group' || d.kind === 'all-tabs') {
      // Expand a synthetic mention into its member tabs. The composer embeds
      // a lightweight tab snapshot so each leaf keeps the URL required by the
      // content-fetch controller.
      const contextsById = new Map((d.tabContexts ?? []).map((tab) => [tab.tabId, tab]))
      for (const tabId of d.tabIds) {
        const tabContext = contextsById.get(tabId)
        flat.push({
          kind: 'browser-tab',
          tabId,
          tabIds: [tabId],
          url: tabContext?.url,
          title: tabContext?.title,
          label: tabContext?.title,
          partition: d.partition ?? options.partition,
        })
      }
    }
  }

  const timeoutMs = options.timeoutMs ?? 12_000
  const settled = await Promise.allSettled(
    flat.map(async (descriptor) => {
      try {
        const { resolved } = await fetchTabAttachment(descriptor, {
          source: 'user-attached-tab',
          callSource: 'chat',
          partition: descriptor.partition ?? options.partition,
          timeoutMs,
        })
        return resolved
      } catch (err) {
        const code = err instanceof ContentFetchError ? err.code : 'extractorThrew'
        const message = err instanceof Error ? err.message : String(err)
        tabContextDebugLog('[CF] resolve failed', descriptor.tabId, code, message)
        const failed: ResolvedAttachmentContent = {
          descriptor,
          canonicalUrl: descriptor.url ?? '',
          urlTransformHash: '',
          title: descriptor.title ?? descriptor.label ?? descriptor.url ?? descriptor.tabId ?? 'Tab',
          contentMarkdown: '',
          methods: [],
          conversionStrategy: 'unknown',
          linkStyle: 'inline',
          fetchedAt: Date.now(),
          truncated: false,
          error: { code, message },
        }
        return failed
      }
    }),
  )

  const resolved = settled
    .map((s): ResolvedAttachmentContent | null => (s.status === 'fulfilled' ? s.value : null))
    .filter((v): v is ResolvedAttachmentContent => v !== null)

  if (options.conversationId) {
    const sources = getSourcesController(options.conversationId)
    for (const att of resolved) {
      if (att.error) continue
      sources.addScraped(att)
    }
  }

  return resolved
}

/**
 * Resolve a turn's attached pages onto its request.
 *
 * Combines the three steps that have to happen BEFORE a runner assembles
 * the message:
 *   1. Pick the effective descriptor list — explicit @-mentions if
 *      any, otherwise an implicit attachment for the active browser
 *      tab (see `getEffectiveTabAttachmentDescriptors`).
 *   2. Resolve each descriptor to its `ResolvedAttachmentContent` via
 *      the content-fetch controller (`resolveTabAttachments`).
 *   3. Stash the result on `request.request.resolvedTabAttachments` so
 *      the shared prompt builder's `[Tab Context]` block reads from
 *      a single, well-known field. Content the conversation's model was
 *      already given, unchanged, is marked so the prompt does not repeat it.
 *
 * Mutates the request in place. Failures inside resolution are non-fatal
 * (each failed attachment surfaces with `error.code` set).
 *
 * Returns a function to call once the turn has completed: it records that
 * this turn's page content reached the model, which is what lets later
 * turns refer back to it.
 */
export async function attachResolvedTabContextToRequest(
  request: BrowserShellChatStartRequest,
  options: { conversationId?: string; runtime?: string } = {},
): Promise<() => void> {
  const explicit = (request.request as { tabAttachments?: unknown }).tabAttachments
  const effective = getEffectiveTabAttachmentDescriptors(
    Array.isArray(explicit)
      ? (explicit as BrowserTabAttachmentDescriptor[])
      : undefined,
    Array.isArray(request.request.attachedPages)
      ? request.request.attachedPages
      : undefined,
    request.request.currentBrowserTab ?? request.context.currentBrowserTab,
    request.request.browserUrl ?? request.context.browserUrl,
  )
  if (effective.length === 0) return () => undefined
  const resolved = await resolveTabAttachments(effective, {
    partition:
      request.context.identity.browsingSessionId ??
      request.context.identity.profileId ??
      undefined,
    conversationId: options.conversationId,
  })
  const plan = planProvidedTabContext({
    conversationId: options.conversationId ?? '',
    runtime: options.runtime,
    messages: request.request.messages ?? [],
    historyMessages: request.request.historyMessages,
  }, resolved)
  ;(request.request as { resolvedTabAttachments?: unknown }).resolvedTabAttachments = plan.attachments
  return plan.commit
}

/** The page content of one turn, from the moment it is attached until the turn ends. */
export interface TurnTabContext {
  /** Pass every event the turn emits. */
  observe(events: readonly { payload?: unknown }[]): void
  /** Call once, when the turn ends. */
  end(ok: boolean): void
}

function isCompaction(event: { payload?: unknown }): boolean {
  const tool = (event.payload as { tool?: { kind?: unknown } } | undefined)?.tool
  return tool?.kind === 'compaction'
}

/**
 * Keep the record of what a conversation's agent holds while a turn runs:
 *  - a turn that completes is remembered (`commit`), so later turns name the
 *    page instead of repeating it;
 *  - a compaction summarises the history, so page content sent before it, or
 *    with this turn, can no longer be assumed to be there word for word.
 */
export function trackTurnTabContext(conversationId: string, commit: () => void): TurnTabContext {
  let compacted = false
  return {
    observe(events) {
      if (compacted || !events.some(isCompaction)) return
      compacted = true
      forgetProvidedTabContext(conversationId)
    },
    end(ok) {
      if (ok && !compacted) commit()
    },
  }
}

/** Attach page content to a turn, whichever agent runtime answers it. */
export async function attachTabContextForTurn(
  request: BrowserShellChatStartRequest,
): Promise<TurnTabContext> {
  const commit = await attachResolvedTabContextToRequest(request, {
    conversationId: request.conversationId,
    runtime: request.context.runtime.provider,
  })
  return trackTurnTabContext(request.conversationId, commit)
}
