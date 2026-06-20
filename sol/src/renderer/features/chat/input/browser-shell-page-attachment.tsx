import * as React from 'react'

import type { ChatInputAttachmentItem } from '@inspector/chat-ui'
import type { BrowserTabContext } from '@inspector/contracts'

import {
  useChatHostActions,
  useChatHostState,
} from '@renderer/features/chat/host/browser-shell-chat-host'
import { useTabs } from '@renderer/features/tabs/context/tabs-context'

import { BrowserShellTabFavicon } from './browser-shell-tab-favicon'
import {
  livePageSnapshot,
  nextStickyPageSnapshot,
  stickySnapshotForTab,
  type StickyPageSnapshot,
} from './browser-shell-page-attachment-state'
import {
  hostnameOrUrl,
  isInternalTabUrl,
} from './browser-shell-url-labels'

const PAGE_ATTACHMENT_ID_PREFIX = 'current-tab:'

export function pageAttachmentIdForConversation(conversationId: string): string {
  return `${PAGE_ATTACHMENT_ID_PREFIX}${conversationId}`
}

export function isPageAttachmentId(id: string): boolean {
  return id.startsWith(PAGE_ATTACHMENT_ID_PREFIX)
}

export interface UseBrowserShellPageAttachmentArgs {
  conversationId: string | null | undefined
  browserTabId: number | null | undefined
}

export interface UseBrowserShellPageAttachmentResult {
  pageItem: ChatInputAttachmentItem | null
  browserTabContext: BrowserTabContext | null
  removeCurrentTabAttachment: () => void
}

/**
 * Derive an auto-attached "current tab" attachment item for the active
 * conversation's tab. Renders as a `kind: 'page'` `PageReferenceCard` above
 * the composer. Returns `null` when:
 *
 * - There is no active conversation,
 * - The user dismissed the card for this conversation,
 * - The hosting tab is missing or sits on an internal URL (chat://, etc).
 *
 * Display data is sourced from the most recent fully-loaded snapshot so
 * navigations don't flash back to the placeholder favicon. The snapshot
 * updates only after the tab finishes loading the next page.
 */
export function useBrowserShellPageAttachment({
  conversationId,
  browserTabId,
}: UseBrowserShellPageAttachmentArgs): UseBrowserShellPageAttachmentResult {
  const hostActions = useChatHostActions()
  const { dismissedCurrentTabByConversationId } = useChatHostState()
  const { tabs } = useTabs()

  const tab = React.useMemo(() => {
    if (browserTabId == null) return null
    return tabs.find((candidate) => candidate.tabId === browserTabId) ?? null
  }, [tabs, browserTabId])

  const dismissed = conversationId
    ? Boolean(dismissedCurrentTabByConversationId[conversationId])
    : false

  // Snapshot of the active tab's last fully-loaded presentation. This keeps
  // the page card stable while navigation metadata arrives in partial updates.
  const [sticky, setSticky] = React.useState<StickyPageSnapshot | null>(null)
  const stickyForCurrentTab = stickySnapshotForTab(sticky, browserTabId)

  // Drop the sticky snapshot when the tracked tab changes (e.g. when the
  // composer switches to a different conversation that owns a different
  // browser tab). Otherwise the new conversation would briefly inherit the
  // previous conversation's page header.
  React.useEffect(() => {
    setSticky((prev) => {
      const next = stickySnapshotForTab(prev, browserTabId)
      return next === prev ? prev : next
    })
  }, [browserTabId])

  // Refresh the sticky snapshot. Gating logic, derived from runtime
  // observation (see debug logs from the merriam → reddit nav):
  //
  // - `tab.loading` is unreliable: it stays `false` through navigation, so
  //   we cannot use it as a "page settled" signal.
  // - When `tab.url` flips to a new page, `tab.title` and `tab.favicons`
  //   can still hold the *previous* page's values for one or more ticks.
  //   The renderer then emits the new page's title, and only later the
  //   new favicon (which can come from a CDN host such as `gstatic.com`
  //   or `redditstatic.com`, so favicon-host matching is NOT a workable
  //   freshness signal).
  // - The reliable freshness signal is `title` differing from the previous
  //   sticky's title: once we see a different title, the new page has
  //   emitted at least one of its own metadata updates.
  //
  // Resulting rules:
  // 1. First snapshot (no prev): commit when title AND favicon are present.
  // 2. Same URL: merge in newly-arrived fields, but never overwrite a
  //    known-good favicon with `undefined` (the favicons array briefly
  //    empties during loads).
  // 3. Cross-URL: commit only when title is present AND favicon is present
  //    AND title differs from prev. Otherwise keep rendering the prev
  //    snapshot so the card doesn't flash to the placeholder.
  React.useEffect(() => {
    if (!tab) return
    if (isInternalTabUrl(tab.url)) return
    setSticky((prev) => nextStickyPageSnapshot(prev, tab))
  }, [tab])

  // Single source of truth for what the card is currently displaying. We
  // also publish this same source up to the chat host so the outbound
  // request payload's `currentBrowserTab` mirrors what the user sees on the
  // card 1:1 (otherwise the agent would receive the live tab data while
  // the user thinks they're attaching the previous page).
  const displayedSource = React.useMemo<StickyPageSnapshot | null>(() => {
    if (!conversationId) return null
    if (dismissed) return null
    if (!tab) return null
    if (isInternalTabUrl(tab.url)) return null
    return stickyForCurrentTab ?? livePageSnapshot(tab)
  }, [conversationId, dismissed, tab, stickyForCurrentTab])

  const pageItem = React.useMemo<ChatInputAttachmentItem | null>(() => {
    if (!conversationId) return null
    if (!displayedSource) return null

    const subtitle = hostnameOrUrl(displayedSource.url)
    const title = displayedSource.title?.trim() || subtitle || 'Page'

    return {
      id: pageAttachmentIdForConversation(conversationId),
      kind: 'page',
      countsForSubmit: false,
      title,
      subtitle,
      icon: (
        <BrowserShellTabFavicon
          favicon={displayedSource.favicon || undefined}
          imageClassName="h-6 w-6 rounded-md"
          fallbackClassName="h-6 w-6 text-blue-500"
        />
      ),
    }
  }, [conversationId, displayedSource])

  const browserTabContext = React.useMemo<BrowserTabContext | null>(() => {
    if (!displayedSource || browserTabId == null) return null

    const subtitle = hostnameOrUrl(displayedSource.url)
    return {
      tabId: String(browserTabId),
      title: displayedSource.title?.trim() || subtitle || displayedSource.url,
      url: displayedSource.url,
      ...(displayedSource.favicon ? { favicon: displayedSource.favicon } : {}),
    }
  }, [browserTabId, displayedSource])

  const removeCurrentTabAttachment = React.useCallback(() => {
    if (!conversationId) return
    hostActions.dismissCurrentTabAttachment(conversationId)
  }, [conversationId, hostActions])

  // Publish what the card is showing to the chat host so the outbound
  // request payload's `currentBrowserTab` matches the card 1:1. When the
  // card is hidden (no conversation/dismissed/internal/no-tab) we publish
  // `null` so the host falls back to its normal behaviour (live tab or
  // undefined under dismissal).
  const publishedUrl = displayedSource?.url
  const publishedTitle = displayedSource?.title
  React.useEffect(() => {
    if (!conversationId) return
    if (publishedUrl && publishedTitle) {
      hostActions.setDisplayedCurrentTab(conversationId, { url: publishedUrl, title: publishedTitle })
    } else {
      hostActions.setDisplayedCurrentTab(conversationId, null)
    }
  }, [conversationId, publishedUrl, publishedTitle, hostActions])

  return { pageItem, browserTabContext, removeCurrentTabAttachment }
}
