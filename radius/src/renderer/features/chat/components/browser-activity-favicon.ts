import type { BrowserToolTargetInfo } from '@inspector/chat-core/agent/browser-harness'

export type BrowserActivityFaviconTab = {
  tabId: string | number
  browserTabId?: string | number
  rendererWebContentsId?: number | null
  url: string
  favicon?: string
}

function comparableUrl(rawUrl: string | undefined): string {
  if (!rawUrl) return ''
  try {
    const url = new URL(rawUrl)
    url.hash = ''
    return url.href
  } catch {
    return rawUrl
  }
}

function urlOrigin(rawUrl: string | undefined): string {
  if (!rawUrl) return ''
  try {
    return new URL(rawUrl).origin
  } catch {
    return ''
  }
}

function isExternalWebUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false
  try {
    const protocol = new URL(rawUrl).protocol
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

function isRadiusInternalFavicon(rawFavicon: string | undefined): boolean {
  if (!rawFavicon) return false
  try {
    return new URL(rawFavicon).protocol === 'radius:'
  } catch {
    return false
  }
}

function isRenderReadyFavicon(rawFavicon: string | undefined): boolean {
  return rawFavicon?.startsWith('data:') === true
}

export function faviconForBrowserActivityTarget(
  target: BrowserToolTargetInfo,
  tabs: readonly BrowserActivityFaviconTab[],
): string | undefined {
  const rendererTabId = target.tabId == null ? '' : String(target.tabId)
  if (rendererTabId) {
    return tabs.find((tab) => String(tab.tabId) === rendererTabId)?.favicon
  }

  // Compatibility for historical events that predate renderer tab identity.
  // Current events must resolve through target.tabId and never cross-match
  // another identity namespace or URL.
  const nativeBrowserTabId = target.browserTabId == null ? '' : String(target.browserTabId)
  const targetWebContentsIds = new Set(
    [target.id, target.webContentsId]
      .filter((value) => value !== undefined && value !== null)
      .map(String),
  )
  const strongIdentityMatch = tabs.find((tab) => (
    (nativeBrowserTabId && tab.browserTabId != null && String(tab.browserTabId) === nativeBrowserTabId) ||
    (tab.rendererWebContentsId != null && targetWebContentsIds.has(String(tab.rendererWebContentsId)))
  ))
  if (strongIdentityMatch?.favicon) return strongIdentityMatch.favicon

  const targetUrl = comparableUrl(target.url)
  const exactUrlMatch = targetUrl
    ? tabs.find((tab) => comparableUrl(tab.url) === targetUrl)
    : undefined
  if (exactUrlMatch?.favicon) return exactUrlMatch.favicon

  const targetOrigin = urlOrigin(target.url)
  if (!targetOrigin) return undefined
  const sameOriginTabs = tabs.filter((tab) => urlOrigin(tab.url) === targetOrigin && tab.favicon)
  if (sameOriginTabs.length === 1) return sameOriginTabs[0].favicon

  // Older snapshots only carried the renderer tab id. Keep that compatibility
  // fallback last and require URL corroboration so a native browserTabId cannot
  // accidentally match an unrelated renderer tab id from another namespace.
  const legacyTargetIds = new Set(
    [target.tabId, target.browserTabId, target.id, target.webContentsId]
      .filter((value) => value !== undefined && value !== null)
      .map(String),
  )
  return tabs.find((tab) => (
    legacyTargetIds.has(String(tab.tabId)) && urlOrigin(tab.url) === targetOrigin
  ))?.favicon
}

/**
 * Tool events retain the target snapshot captured when the event started. A
 * newly opened tab can therefore carry Radius's New Tab favicon even after the
 * same native tab has navigated to Reddit, X, or another site. Prefer the live
 * tab-strip favicon whenever identity or URL still resolves to that tab.
 */
export function faviconSourceForBrowserActivityTarget(
  target: BrowserToolTargetInfo,
  tabs: readonly BrowserActivityFaviconTab[],
): string | undefined {
  const eventFavicon = isExternalWebUrl(target.url) && isRadiusInternalFavicon(target.favicon)
    ? undefined
    : target.favicon
  const liveFavicon = faviconForBrowserActivityTarget(target, tabs)
  return (isRenderReadyFavicon(liveFavicon) ? liveFavicon : undefined)
    ?? (isRenderReadyFavicon(eventFavicon) ? eventFavicon : undefined)
    ?? liveFavicon
    ?? eventFavicon
    ?? target.url
}
