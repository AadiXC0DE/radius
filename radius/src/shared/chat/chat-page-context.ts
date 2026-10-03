import type { MentionContextDescriptor } from '@inspector/contracts'
import { parseChatPageUrl } from './chat-url'

const PAGE_CONTEXT_FRAGMENT_KEY = 'radiusPageContext'

/** A one-time page-context seed owned by the destination tab, not a transcript. */
export interface ChatPageContextSeed {
  chatId: string
  page: MentionContextDescriptor & { kind: 'browser-tab'; id: string; tabId: string; url: string; label: string }
}

/** Birth-only, document-local data. A fragment never reaches the page server or
 * a Referer header; boot consumes it before loading the heavy chat module. */
export function withChatPageContextSeed(rawUrl: string, seed: ChatPageContextSeed | undefined): string {
  if (!seed || parseChatPageUrl(rawUrl) !== seed.chatId) return rawUrl
  const url = new URL(rawUrl)
  const fragment = new URLSearchParams(url.hash.slice(1))
  fragment.set(PAGE_CONTEXT_FRAGMENT_KEY, JSON.stringify(seed))
  url.hash = fragment.toString()
  return url.toString()
}

export function readChatPageContextSeedFromUrl(rawUrl: string): ChatPageContextSeed | undefined {
  try {
    const chatId = parseChatPageUrl(rawUrl)
    if (!chatId) return undefined
    const raw = new URLSearchParams(new URL(rawUrl).hash.slice(1)).get(PAGE_CONTEXT_FRAGMENT_KEY)
    const seed = raw ? normalizeChatPageContextSeed(JSON.parse(raw)) : undefined
    return seed?.chatId === chatId ? seed : undefined
  } catch {
    return undefined
  }
}

export function stripChatPageContextSeedFromUrl(rawUrl: string): string {
  try {
    if (!parseChatPageUrl(rawUrl)) return rawUrl
    const url = new URL(rawUrl)
    const fragment = new URLSearchParams(url.hash.slice(1))
    if (!fragment.has(PAGE_CONTEXT_FRAGMENT_KEY)) return rawUrl
    fragment.delete(PAGE_CONTEXT_FRAGMENT_KEY)
    url.hash = fragment.toString()
    return url.toString()
  } catch {
    return rawUrl
  }
}

export function normalizeChatPageContextSeed(value: unknown): ChatPageContextSeed | undefined {
  if (!value || typeof value !== 'object') return undefined
  const { chatId, page } = value as Partial<ChatPageContextSeed>
  if (typeof chatId !== 'string' || !chatId.trim() || !page || typeof page !== 'object') return undefined
  if (page.kind !== 'browser-tab' || typeof page.tabId !== 'string' || !/^tab:[1-9]\d*$/.test(page.tabId)) return undefined
  if (typeof page.url !== 'string' || !page.url.trim()) return undefined
  return {
    chatId: chatId.trim(),
    page: {
      kind: 'browser-tab',
      path: 'browser-tab',
      id: page.tabId,
      tabId: page.tabId,
      url: page.url,
      label: typeof page.label === 'string' && page.label.trim() ? page.label : page.url,
      ...(typeof page.favicon === 'string' && page.favicon ? { favicon: page.favicon } : {}),
    },
  }
}

export function pageContextForChat(
  seed: ChatPageContextSeed | null | undefined,
  chatId: string | null,
  dismissedPageContextId: string | null | undefined,
): ChatPageContextSeed['page'] | null {
  return seed?.chatId === chatId && seed.page.id !== dismissedPageContextId ? seed.page : null
}

export function withPageContextMention(
  mentions: MentionContextDescriptor[],
  page: ChatPageContextSeed['page'] | null,
): MentionContextDescriptor[] {
  if (!page || mentions.some(mention => mention.kind === 'browser-tab' &&
    (mention.tabId ?? mention.id) === page.tabId)) return mentions
  return [page, ...mentions]
}
