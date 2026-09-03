import type { BrowserToolTargetInfo } from '@inspector/chat-core/agent/browser-harness'
import { isRadiusChromeFavicon } from '@renderer/features/tabs/lib/chat-page-favicon'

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
    const origin = new URL(rawUrl).origin
    // Non-special schemes (radius://, about:, blob:) report the opaque origin
    // "null", which would make every internal page look same-origin.
    return origin === 'null' ? '' : origin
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
  if (isRadiusChromeFavicon(rawFavicon)) return true
  try {
    return new URL(rawFavicon).protocol === 'radius:'
  } catch {
    return false
  }
}

function isRenderReadyFavicon(rawFavicon: string | undefined): boolean {
  return rawFavicon?.startsWith('data:') === true
}

/**
 * A favicon candidate is usable for a browser activity row unless the row
 * targets an external site and the candidate is Radius chrome artwork (the
 * New Tab logomark, the chat streaming/done indicators, ...). Those only ever
 * belong to internal pages; on an external target they are a stale snapshot
 * or a mis-resolved tab.
 */
function usableFavicon(rawFavicon: string | undefined, targetUrl: string | undefined): string | undefined {
  if (!rawFavicon) return undefined
  if (isExternalWebUrl(targetUrl) && isRadiusInternalFavicon(rawFavicon)) return undefined
  return rawFavicon
}

/**
 * Tab ids reach the model in several spellings (`8`, `tab_8`, `tab:8`); the
 * strip lists the bare number. Compare on the bare form.
 */
function bareTabId(value: string | number | null | undefined): string {
  if (value === undefined || value === null) return ''
  return String(value).trim().replace(/^tab[_:]/i, '')
}

function idSet(values: Array<string | number | null | undefined>): Set<string> {
  return new Set(values.map(bareTabId).filter((value) => value !== ''))
}

/**
 * Resolve the live tab-strip favicon for a browser tool target.
 *
 * Identity numbers reach this function from three different namespaces — the
 * native fork browser-tab id, the main-process WebContents id (`id` /
 * `webContentsId` on the event), and the renderer contentview handle id
 * (`tabId` / `rendererWebContentsId` on the strip, which also fills
 * `browserTabId` when the native id is unavailable). They are all small
 * sequential integers, so raw equality across them is meaningless: a Reddit
 * page whose main WebContents id is 7 must not light up the chat tab whose
 * renderer handle id is 7.
 *
 * Current events carry the renderer tab id as `target.tabId`; that is a
 * same-namespace lookup against the strip and never falls through to other
 * ids. Everything else is compatibility for events that predate renderer tab
 * identity, and every id match there has to agree with the target's origin.
 */
export function faviconForBrowserActivityTarget(
  target: BrowserToolTargetInfo,
  tabs: readonly BrowserActivityFaviconTab[],
): string | undefined {
  const targetOrigin = urlOrigin(target.url)
  const originAgrees = (tab: BrowserActivityFaviconTab): boolean =>
    !targetOrigin || urlOrigin(tab.url) === targetOrigin

  const rendererTabId = bareTabId(target.tabId)
  if (rendererTabId) {
    const match = tabs.find((tab) => bareTabId(tab.tabId) === rendererTabId && originAgrees(tab))
    return usableFavicon(match?.favicon, target.url)
  }

  if (!targetOrigin) return faviconForUrlLessTarget(target, tabs)

  const sameOriginTabs = tabs.filter((tab) => urlOrigin(tab.url) === targetOrigin)
  const candidate = (tab: BrowserActivityFaviconTab | undefined): string | undefined =>
    usableFavicon(tab?.favicon, target.url)

  const nativeBrowserTabIds = idSet([target.browserTabId])
  const webContentsIds = idSet([target.id, target.webContentsId])
  const anyTargetIds = idSet([target.browserTabId, target.id, target.webContentsId])

  const identityMatch = sameOriginTabs.find((tab) => (
    (tab.browserTabId != null && nativeBrowserTabIds.has(bareTabId(tab.browserTabId))) ||
    (tab.rendererWebContentsId != null && webContentsIds.has(bareTabId(tab.rendererWebContentsId)))
  ))
  const identityFavicon = candidate(identityMatch)
  if (identityFavicon) return identityFavicon

  const targetUrl = comparableUrl(target.url)
  const exactUrlFavicon = candidate(sameOriginTabs.find((tab) => comparableUrl(tab.url) === targetUrl))
  if (exactUrlFavicon) return exactUrlFavicon

  const usableSameOriginTabs = sameOriginTabs.filter((tab) => candidate(tab))
  if (usableSameOriginTabs.length === 1) return candidate(usableSameOriginTabs[0])

  // Older snapshots only carried the renderer tab id. Same-origin agreement
  // keeps that compatibility match from crossing id namespaces.
  return candidate(sameOriginTabs.find((tab) => anyTargetIds.has(bareTabId(tab.tabId))))
}

/**
 * A target without a URL is an argument-only target: a `browser_claim_tab`
 * row whose result never arrived or failed (tab asleep, claim rejected). The
 * ids the model passes there come straight from the `browser_tabs` listing,
 * i.e. the renderer strip's own `tabId`/`browserTabId`, so matching them
 * against the strip is a same-namespace lookup. Nothing else is known about
 * the target, so this is the only case where an id match needs no origin.
 */
function faviconForUrlLessTarget(
  target: BrowserToolTargetInfo,
  tabs: readonly BrowserActivityFaviconTab[],
): string | undefined {
  const requestedIds = idSet([target.tabId, target.browserTabId])
  if (requestedIds.size === 0) return undefined
  const match = tabs.find((tab) => (
    requestedIds.has(bareTabId(tab.tabId)) ||
    (tab.browserTabId != null && requestedIds.has(bareTabId(tab.browserTabId)))
  ))
  return match?.favicon || undefined
}

/**
 * Tool events retain the target snapshot captured when the event started. A
 * newly opened tab can therefore carry Radius's New Tab favicon even after the
 * same native tab has navigated to Reddit, X, or another site. Prefer a
 * render-ready (data URI) favicon — the live tab first, then the event's own
 * snapshot — before anything that still has to be resolved, and finally the
 * page URL, which the favicon cache resolves through the host.
 */
export function faviconSourceForBrowserActivityTarget(
  target: BrowserToolTargetInfo,
  tabs: readonly BrowserActivityFaviconTab[],
): string | undefined {
  const eventFavicon = usableFavicon(target.favicon, target.url)
  const liveFavicon = faviconForBrowserActivityTarget(target, tabs)
  return (isRenderReadyFavicon(liveFavicon) ? liveFavicon : undefined)
    ?? (isRenderReadyFavicon(eventFavicon) ? eventFavicon : undefined)
    ?? liveFavicon
    ?? eventFavicon
    ?? target.url
}
