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
  /** Fork-native lookup: BrowserWindow.getBrowserTab(browserTabId).webContents. */
  browserTabTarget(browserTabId: number, browserWindowId: number | null): WebContents | null
  /** Direct Electron lookup for a renderer-reported WebContents id. */
  rendererTarget(rendererWebContentsId: number): WebContents | null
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

function corroboratesSnapshot(
  candidate: WebContents,
  browserTabId: number | null,
  expectedUrl: string,
): boolean {
  const candidateTabId = candidateBrowserTabId(candidate)
  if (browserTabId !== null && candidateTabId !== null && candidateTabId !== browserTabId) {
    return false
  }
  return !expectedUrl || urlsMatch(safeUrl(candidate), expectedUrl)
}

function corroboratesExactRendererIdentity(
  candidate: WebContents,
  browserTabId: number | null,
): boolean {
  const candidateTabId = candidateBrowserTabId(candidate)
  return browserTabId === null || candidateTabId === null || candidateTabId === browserTabId
}

function resolveOnce(
  snapshot: AgentTabSnapshot,
  providers: OwnedPageResolveProviders,
): WebContents | null {
  const identity = snapshot.identity
  const browserTabId = parsePositiveInteger(identity?.browserTabId) ?? parsePositiveInteger(snapshot.browserTabId)
  const browserWindowId = parsePositiveInteger(identity?.browserWindowId)
  const expectedUrl = snapshot.url?.trim() ?? ''

  if (browserTabId !== null) {
    const native = live(providers.browserTabTarget(browserTabId, browserWindowId))
    if (native) {
      // A corroborated native identity remains authoritative across redirects.
      // Some restored windows can return a numerically colliding WebContents
      // with no exposed browser identity, so those results must still agree
      // with the renderer snapshot URL before they are trusted.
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

  const exactRendererId = parsePositiveInteger(identity?.rendererWebContentsId)
  const rendererId = exactRendererId ?? parsePositiveInteger(snapshot.webContentsId)
  if (rendererId !== null) {
    // Cold background tabs can be materialized in the renderer before they
    // appear in BrowserWindow.getBrowserTab() or webContents.getAllWebContents().
    // webContents.fromId() can still resolve that exact renderer-provided id.
    // An explicit rendererWebContentsId is process-global and remains stable
    // across redirects, so only a contradictory browser-tab identity rejects
    // it. Legacy flat webContentsId values still need URL corroboration because
    // older snapshots can carry a native tab id in that field.
    const corroboratesRenderer = (candidate: WebContents) => exactRendererId !== null
      ? corroboratesExactRendererIdentity(candidate, browserTabId)
      : corroboratesSnapshot(candidate, browserTabId, expectedUrl)
    const direct = live(providers.rendererTarget(rendererId))
    if (direct && corroboratesRenderer(direct)) return direct

    const byId = providers.candidates().find((candidate) => candidate.id === rendererId)
    const liveById = live(byId)
    if (liveById && corroboratesRenderer(liveById)) return liveById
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
