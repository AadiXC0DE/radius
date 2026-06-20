import type {
  BrowserTabAttachmentDescriptor,
  BrowserTabContext,
} from '@inspector/contracts'
import type { PageReferenceLike } from '@inspector/chat-ui/UserMessage'

import { BROWSER_SHELL_MENTION_PATHS } from './browser-shell-mention-paths.ts'
import { hostnameOrUrl } from './browser-shell-url-labels'

export type BrowserShellPageReference = PageReferenceLike & {
  kind?: 'browser-tab'
  tabId?: string
}

export interface PageReferencesForSend {
  pageReferences: BrowserShellPageReference[]
  usedImplicitCurrentTab: boolean
}

function trimmed(value: string | null | undefined): string {
  return value?.trim() ?? ''
}

function pageLabel(title: string | null | undefined, url: string | null | undefined): string {
  const titleText = trimmed(title)
  if (titleText) return titleText
  return hostnameOrUrl(url) || trimmed(url) || 'Page'
}

function isWebPageUrl(url: string): boolean {
  try {
    const protocol = new URL(url).protocol
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

function pageReferenceForTab(input: {
  tabId?: string
  title?: string
  url?: string
  favicon?: string
  requireWebPageUrl?: boolean
}): BrowserShellPageReference | null {
  const url = trimmed(input.url)
  if (!url) return null
  if (input.requireWebPageUrl && !isWebPageUrl(url)) return null
  const tabId = trimmed(input.tabId)

  return {
    id: tabId || url,
    path: BROWSER_SHELL_MENTION_PATHS.browserTab,
    kind: 'browser-tab',
    ...(tabId ? { tabId } : {}),
    label: pageLabel(input.title, url),
    url,
    ...(input.favicon ? { favicon: input.favicon } : {}),
  }
}

function tabReferenceKey(tabId: string | undefined): string | null {
  const value = trimmed(tabId)
  if (!value) return null
  return value.startsWith('tab:') ? value : `tab:${value}`
}

function dedupePageReferences(
  pageReferences: readonly BrowserShellPageReference[],
): BrowserShellPageReference[] {
  const seen = new Map<string, number>()
  const out: BrowserShellPageReference[] = []

  for (const reference of pageReferences) {
    const key = tabReferenceKey(reference.tabId) ?? reference.url ?? reference.id
    const existingIndex = seen.get(key)
    if (existingIndex != null) {
      const existing = out[existingIndex]
      const kind = existing.kind ?? reference.kind
      const tabId = existing.tabId ?? reference.tabId
      const workspacePath = existing.workspacePath ?? reference.workspacePath
      const url = reference.url || existing.url
      const favicon = reference.favicon || existing.favicon
      out[existingIndex] = {
        id: existing.id,
        path: existing.path,
        label: reference.label || existing.label,
        ...(kind ? { kind } : {}),
        ...(tabId ? { tabId } : {}),
        ...(workspacePath ? { workspacePath } : {}),
        ...(url ? { url } : {}),
        ...(favicon ? { favicon } : {}),
      }
      continue
    }
    seen.set(key, out.length)
    out.push(reference)
  }

  return out
}

export function pageReferencesFromTabAttachments(
  tabAttachments: readonly BrowserTabAttachmentDescriptor[],
): BrowserShellPageReference[] {
  const refs: BrowserShellPageReference[] = []

  for (const attachment of tabAttachments) {
    if (attachment.kind === 'browser-tab') {
      const ref = pageReferenceForTab({
        tabId: attachment.tabId ?? attachment.tabIds[0],
        title: attachment.title ?? attachment.label,
        url: attachment.url,
        favicon: attachment.favicon,
      })
      if (ref) refs.push(ref)
      continue
    }

    const contextsById = new Map(
      (attachment.tabContexts ?? []).map((context) => [context.tabId, context]),
    )
    for (const tabId of attachment.tabIds) {
      const context = contextsById.get(tabId)
      const ref = pageReferenceForTab({
        tabId,
        title: context?.title,
        url: context?.url,
      })
      if (ref) refs.push(ref)
    }
  }

  return dedupePageReferences(refs)
}

export function pageReferenceFromCurrentBrowserTab(
  currentBrowserTab: BrowserTabContext | null | undefined,
): BrowserShellPageReference | null {
  if (!currentBrowserTab) return null
  return pageReferenceForTab({
    tabId: currentBrowserTab.tabId,
    title: currentBrowserTab.title,
    url: currentBrowserTab.url,
    favicon: currentBrowserTab.favicon,
    requireWebPageUrl: true,
  })
}

export function buildPageReferencesForSend(input: {
  tabAttachments: readonly BrowserTabAttachmentDescriptor[]
  currentBrowserTab?: BrowserTabContext
}): PageReferencesForSend {
  const current = pageReferenceFromCurrentBrowserTab(input.currentBrowserTab)
  const explicit = pageReferencesFromTabAttachments(input.tabAttachments)
  return {
    pageReferences: dedupePageReferences([
      ...(current ? [current] : []),
      ...explicit,
    ]),
    usedImplicitCurrentTab: Boolean(current),
  }
}
