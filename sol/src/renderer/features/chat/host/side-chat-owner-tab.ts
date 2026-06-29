import { parseSolCoreExtensionSurfaceUrl } from '../../../../shared/sol-core-surfaces/index.ts'

/**
 * A chat conversation surface — the dev `sol://chat...` page or the Sol Core
 * extension chat host (`…/pages/chat/index.html`, with or without an id). Never
 * a controllable browser target, so never a side chat's owner page.
 *
 * Kept free of React/Electron imports so the owner resolution can be unit-tested.
 */
export function isChatSurfaceContextUrl(rawUrl: string | undefined): boolean {
  const url = rawUrl?.trim() ?? ''
  if (/^sol:\/\/chat(?:[/?#]|$)/i.test(url)) return true
  return parseSolCoreExtensionSurfaceUrl(url)?.surfaceName === 'chat'
}

function isEligibleOwnerUrl(rawUrl: string | undefined): boolean {
  const url = rawUrl?.trim()
  return Boolean(url) && !isChatSurfaceContextUrl(url)
}

export interface SideChatOwnerTabInput {
  /** The tab the live browser view resolved the side chat onto. */
  requestedTabId: number
  /** Tabs currently visible in that browser view. */
  visibleBrowserTabIds: readonly number[]
  /** Resolve a tab id to its current URL (undefined if the tab is gone). */
  urlForTabId: (tabId: number) => string | undefined
  /**
   * The conversation's durable attached page (last page the side chat was
   * anchored to), used when the live view no longer surfaces it.
   */
  durableAttachedTabId?: number | null
}

/**
 * Resolve which browser tab a side chat is anchored to. When the resolved tab
 * is the chat surface itself, recover the attached page:
 *
 * 1. A non-chat page visible in the same browser view (the normal docked case).
 * 2. The conversation's DURABLE attached page, even when it is no longer in the
 *    live visible set — the side chat's active browser view can drift (the user
 *    focuses another split, or the view only surfaces the chat) and recomputing
 *    purely from the live view collapses the anchor onto the chat surface, which
 *    makes browser turns target the chat page and open a stray owned tab. The
 *    durable page is used only while it still exists and is a real, eligible
 *    page; if it was closed we keep the requested tab so a fresh owned tab is
 *    the correct outcome downstream.
 */
export function resolveSideChatOwnerTabId(input: SideChatOwnerTabInput): number {
  const { requestedTabId, visibleBrowserTabIds, urlForTabId, durableAttachedTabId } = input
  if (!isChatSurfaceContextUrl(urlForTabId(requestedTabId))) return requestedTabId

  const visibleOwner = visibleBrowserTabIds.find((tabId) => (
    tabId !== requestedTabId && isEligibleOwnerUrl(urlForTabId(tabId))
  ))
  if (visibleOwner !== undefined) return visibleOwner

  if (
    durableAttachedTabId != null &&
    Number.isFinite(durableAttachedTabId) &&
    durableAttachedTabId !== requestedTabId &&
    isEligibleOwnerUrl(urlForTabId(durableAttachedTabId))
  ) {
    return durableAttachedTabId
  }

  return requestedTabId
}
