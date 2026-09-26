import type { WebContents } from 'electron'

import type { AgentTabSnapshot } from '@shared/tabs/agent-tabs'

import type { BrowserHarnessRendererTabIdentity } from './renderer-tab-identity.ts'

/**
 * Deterministic owned-page target resolution. The renderer constructs the tab
 * (it owns the fork-specific creation options: partition, popups, preload) and
 * replies with the tab's identity; main resolves the live WebContents from
 * AUTHORITATIVE keys only:
 *
 *   1. the fork's native browser-tab registry (BrowserWindow.getBrowserTab),
 *      keyed by the snapshot's browserTabId;
 *   2. a tracked candidate whose fork identity carries that browserTabId;
 *   3. the renderer-reported WebContents id, only when its browser-tab
 *      identity and live URL corroborate the renderer snapshot.
 *
 * No before/after snapshot diffing or URL-only target selection — the failure
 * mode of the old open path was precisely that it inferred identity instead
 * of being told it. URL agreement is only a corroborating guard against id
 * namespace collisions. A short bounded retry covers the native registration
 * race between the renderer's reply and main observing the new WebContents.
 */

export type OwnedPageResolveProviders = {
  /**
   * Fork-native lookup: BrowserWindow.getBrowserTab(browserTabId).webContents.
   * Must resolve the id through the fork's browser-tab model (never through
   * `webContents.fromId`, which indexes a different namespace): its result is
   * trusted as that tab even when the WebContents exposes no identity.
   */
  browserTabTarget(browserTabId: number): WebContents | null
  /** Direct Electron lookup for a renderer-reported WebContents id. */
  /** All live tracked WebContents (session/web-contents-tracker). */
  candidates(): WebContents[]
  sleep(ms: number): Promise<void>
}

// Production traces ("opened in the renderer (browserTabId N) but no matching
// WebContents appeared in the main process") show the renderer materializing a
// new tab slower than the previous 0.8 s budget under load; allow ~3 s.
export const OWNED_PAGE_RESOLVE_ATTEMPTS = 30
export const OWNED_PAGE_RESOLVE_DELAY_MS = 100

type ForkIdentityCarrier = WebContents & {
  browserTabId?: number
  getBrowserIdentity?: () => { browserTabId?: number }
}

function parsePositiveInteger(value: unknown): number | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return value
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const parsed = Number(trimmed)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
}

/** The browser tab id a WebContents carries on the fork (property or getBrowserIdentity()), else null. */
export function browserTabIdentityOf(candidate: WebContents): number | null {
  return candidateBrowserTabId(candidate)
}

function candidateBrowserTabId(candidate: WebContents): number | null {
  const typed = candidate as ForkIdentityCarrier
  if (typeof typed.browserTabId === 'number' && Number.isSafeInteger(typed.browserTabId) && typed.browserTabId > 0) {
    return typed.browserTabId
  }
  try {
    const identity = typed.getBrowserIdentity?.()
    if (
      typeof identity?.browserTabId === 'number' &&
      Number.isSafeInteger(identity.browserTabId) &&
      identity.browserTabId > 0
    ) {
      return identity.browserTabId
    }
  } catch {
    return null
  }
  return null
}

function live(candidate: WebContents | null | undefined): WebContents | null {
  if (!candidate) return null
  try {
    return candidate.isDestroyed() ? null : candidate
  } catch {
    return null
  }
}

function safeUrl(candidate: WebContents): string {
  try {
    return candidate.getURL()
  } catch {
    return ''
  }
}

function normalizeUrlForMatch(raw: string): string {
  try {
    const url = new URL(raw)
    url.hash = ''
    return `${url.origin}${url.pathname}${url.search}`
  } catch {
    return raw
  }
}

function urlsMatch(left: string, right: string): boolean {
  if (!left || !right) return false
  return left === right || normalizeUrlForMatch(left) === normalizeUrlForMatch(right)
}

// eTLD+1 without a public-suffix list: the last two labels, or three when the
// second-level label is a generic registry label under a two-letter ccTLD
// (example.co.uk). Good enough for "same site" corroboration; the fork
// identity check above is what actually prevents binding a wrong tab.
const SECOND_LEVEL_REGISTRY_LABELS = new Set(['co', 'com', 'org', 'net', 'gov', 'edu', 'ac', 'or', 'ne', 'go'])

export function registrableSite(rawUrl: string): string {
  let hostname = ''
  try {
    hostname = new URL(rawUrl).hostname.toLowerCase()
  } catch {
    return ''
  }
  if (!hostname || /^[\d.]+$/.test(hostname) || hostname.includes(':')) return hostname
  const labels = hostname.split('.').filter(Boolean)
  if (labels.length <= 2) return labels.join('.')
  const [tld, second] = [labels[labels.length - 1], labels[labels.length - 2]]
  const keep = tld.length === 2 && SECOND_LEVEL_REGISTRY_LABELS.has(second) ? 3 : 2
  return labels.slice(-keep).join('.')
}

/**
 * Does the live page corroborate the URL the chat context named for the tab?
 * Exact/normalized match, the initial empty document of a tab that has not
 * committed yet, or any page on the same registrable site (redirects).
 */
export function urlCorroborates(liveUrl: string, expectedUrl: string): boolean {
  if (urlsMatch(liveUrl, expectedUrl)) return true
  if (!liveUrl || liveUrl === 'about:blank') return true
  const liveSite = registrableSite(liveUrl)
  const expectedSite = registrableSite(expectedUrl)
  return Boolean(liveSite) && liveSite === expectedSite
}

function corroboratesSnapshot(
  candidate: WebContents,
  browserTabId: number | null,
  expectedUrl: string,
): boolean {
  const candidateTabId = candidateBrowserTabId(candidate)
  if (browserTabId !== null && candidateTabId !== null) {
    // The fork identity is authoritative: it names this exact tab whether or
    // not the page has navigated since the snapshot (redirects, in-site
    // navigation while the claim was in flight).
    return candidateTabId === browserTabId
  }
  // No exposed identity: only the fork's own browser-tab lookup result gets
  // here (resolveOnce), and the tracked-candidate scan requires identity, so
  // the lenient URL rule (initial empty document, same registrable site)
  // never promotes a WebContents that merely matched by number.
  return !expectedUrl || urlCorroborates(safeUrl(candidate), expectedUrl)
}


function resolveOnce(
  snapshot: AgentTabSnapshot,
  providers: OwnedPageResolveProviders,
): WebContents | null {
  const identity = snapshot.identity
  const browserTabId = parsePositiveInteger(identity?.browserTabId) ?? parsePositiveInteger(snapshot.browserTabId)
  const expectedUrl = snapshot.url?.trim() ?? ''

  if (browserTabId !== null) {
    const native = live(providers.browserTabTarget(browserTabId))
    if (native) {
      // The provider resolved the id through the fork's browser-tab model, so
      // this IS the tab; an exposed identity confirms it across redirects. A
      // result without an exposed identity (some restored windows) is still
      // the fork's own answer for the id — the URL check below is a sanity
      // guard against a stale snapshot, not the source of identity. Nothing
      // found by WebContents id alone reaches this branch (see wiring).
      const nativeBrowserTabId = candidateBrowserTabId(native)
      if (nativeBrowserTabId === browserTabId) return native
      if (nativeBrowserTabId === null && corroboratesSnapshot(native, browserTabId, expectedUrl)) return native
    }

    const matches = providers.candidates().filter((candidate) => (
      live(candidate) &&
      candidateBrowserTabId(candidate) === browserTabId &&
      corroboratesSnapshot(candidate, browserTabId, expectedUrl)
    ))
    if (matches.length === 1) return matches[0]
  }

  return null
}

export async function resolveOwnedPageWebContents(
  snapshot: AgentTabSnapshot,
  providers: OwnedPageResolveProviders,
  options: { attempts?: number; delayMs?: number } = {},
): Promise<WebContents> {
  const attempts = options.attempts ?? OWNED_PAGE_RESOLVE_ATTEMPTS
  const delayMs = options.delayMs ?? OWNED_PAGE_RESOLVE_DELAY_MS

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (attempt > 0) await providers.sleep(delayMs)
    const resolved = resolveOnce(snapshot, providers)
    if (resolved) return resolved
  }

  throw new Error(
    `Agent browser page opened in the renderer (browserTabId ${snapshot.identity?.browserTabId ?? snapshot.browserTabId}) ` +
    'but no matching WebContents appeared in the main process.',
  )
}

export function rendererTabIdentity(snapshot: AgentTabSnapshot): BrowserHarnessRendererTabIdentity {
  return {
    tabId: snapshot.identity?.tabId ?? snapshot.tabId,
    browserTabId: snapshot.identity?.browserTabId ?? snapshot.browserTabId,
    ...(snapshot.favicon ? { favicon: snapshot.favicon } : {}),
  }
}
