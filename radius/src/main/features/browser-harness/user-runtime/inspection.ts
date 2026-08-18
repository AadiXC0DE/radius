import type { WebContents } from 'electron'

import { getBrowserPageSession } from '../page-session/index.ts'

const DEFAULT_INSPECT_ROUTE_LIMIT = 12
const DEFAULT_INSPECT_TEXT_LIMIT = 2_000
const MAX_INSPECT_ROUTE_LIMIT = 30
const MAX_INSPECT_TEXT_LIMIT = 20_000

export type BrowserRunInspectPageOptions = {
  includeText: boolean
  maxTextChars: number
}

export type BrowserRunInspectRoutesOptions = {
  urls: string[]
  limit: number
  sameOrigin: boolean
  restoreStartUrl: boolean
  waitUntil: 'load' | 'domcontentloaded'
  page: BrowserRunInspectPageOptions
}

type BrowserRunInspectionLink = {
  href?: unknown
}

type BrowserRunPageInspection = {
  url?: unknown
  links?: BrowserRunInspectionLink[]
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.max(min, Math.min(Math.floor(number), max))
}

export function normalizeBrowserRunInspectPageOptions(input: unknown = {}): BrowserRunInspectPageOptions {
  const candidate = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  return {
    includeText: candidate.includeText === true,
    maxTextChars: clampNumber(candidate.maxTextChars, DEFAULT_INSPECT_TEXT_LIMIT, 0, MAX_INSPECT_TEXT_LIMIT),
  }
}

export function normalizeBrowserRunInspectRoutesOptions(input: unknown = {}): BrowserRunInspectRoutesOptions {
  const candidate = Array.isArray(input)
    ? { urls: input }
    : input && typeof input === 'object'
      ? input as Record<string, unknown>
      : {}
  const urls = Array.isArray(candidate.urls)
    ? candidate.urls.filter((url): url is string => typeof url === 'string' && url.trim().length > 0)
    : []

  return {
    urls,
    limit: clampNumber(candidate.limit, DEFAULT_INSPECT_ROUTE_LIMIT, 1, MAX_INSPECT_ROUTE_LIMIT),
    sameOrigin: candidate.sameOrigin !== false,
    restoreStartUrl: candidate.restoreStartUrl !== false,
    waitUntil: candidate.waitUntil === 'load' ? 'load' : 'domcontentloaded',
    page: normalizeBrowserRunInspectPageOptions(candidate),
  }
}

export function resolveBrowserRunInspectRouteUrls(
  urls: string[],
  baseUrl: string,
  sameOrigin: boolean,
  limit: number,
): string[] {
  let base: URL
  try {
    base = new URL(baseUrl)
  } catch {
    return []
  }

  const seen = new Set<string>()
  const resolved: string[] = []
  for (const rawUrl of urls) {
    if (resolved.length >= limit) break
    try {
      const next = new URL(rawUrl, base)
      if (!['http:', 'https:'].includes(next.protocol)) continue
      if (sameOrigin && next.origin !== base.origin) continue
      const href = next.href
      if (seen.has(href)) continue
      seen.add(href)
      resolved.push(href)
    } catch {
      // Ignore malformed page-discovered URLs; the agent can still inspect returned pages.
    }
  }
  return resolved
}

export function discoverBrowserRunInspectRouteUrls(
  inspection: BrowserRunPageInspection,
  sameOrigin: boolean,
  limit: number,
): string[] {
  const currentUrl = typeof inspection.url === 'string' ? inspection.url : ''
  const discovered = [
    currentUrl,
    ...(Array.isArray(inspection.links)
      ? inspection.links
        .map((link) => link?.href)
        .filter((href): href is string => typeof href === 'string' && href.length > 0)
      : []),
  ]
  return resolveBrowserRunInspectRouteUrls(discovered, currentUrl, sameOrigin, limit)
}

export async function inspectBrowserRunPage(
  wc: WebContents,
  input?: unknown,
): Promise<Record<string, unknown>> {
  const options = normalizeBrowserRunInspectPageOptions(input)
  return getBrowserPageSession(wc).inspectPage(options)
}
