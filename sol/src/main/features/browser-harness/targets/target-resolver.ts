import type { SolAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'
import { isNewtabUrl } from '../../../../shared/internal-pages/urls.ts'

export interface BrowserHarnessTargetCandidate {
  id: number
  getURL(): string
  isDestroyed(): boolean
}

type BrowserHarnessTargetResolverOptions = {
  allowDisallowedInitialTarget?: boolean
  requireCurrentTabUrlMatch?: boolean
}

const CHAT_PAGE_TARGET_ERROR =
  'Browser harness cannot target the chat page. Use browser_navigate or browser.tabs.open({ background: true }) to create an agent browser target first.'

function normalizeUrlForMatch(raw: string | undefined): string {
  if (!raw) return ''
  try {
    const url = new URL(raw)
    url.hash = ''
    return `${url.origin}${url.pathname}${url.search}`
  } catch {
    return raw
  }
}

function parseWebContentsId(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null
  }
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const parsed = Number(trimmed)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
}

function candidateUrl(candidate: BrowserHarnessTargetCandidate): string {
  try {
    return candidate.getURL()
  } catch {
    return ''
  }
}

export function browserHarnessTargetUrl(context: SolAgentHostBrowserHarnessContext | undefined): string {
  return (
    context?.currentBrowserTab?.url ??
    context?.browserUrl ??
    ''
  )
}

export function isBrowserHarnessDisallowedTargetUrl(raw: string | undefined): boolean {
  if (!raw) return false
  try {
    const url = new URL(raw)
    // The new-tab page is served at the chat URL (NEWTAB_URL = sol://chat/),
    // so a bare sol://chat tab is a real, navigable browser tab the harness
    // may target. Only an actual chat conversation (sol://chat?id=...) is the
    // agent's own UI surface that must not be targeted.
    return (url.protocol === 'sol:' || url.protocol === 'browser-shell:') &&
      url.hostname === 'chat' &&
      !isNewtabUrl(raw)
  } catch {
    return false
  }
}

export function assertBrowserHarnessTargetAllowed(
  context: SolAgentHostBrowserHarnessContext | undefined,
): void {
  const targetUrl = browserHarnessTargetUrl(context)
  if (isBrowserHarnessDisallowedTargetUrl(targetUrl)) {
    throw new Error(CHAT_PAGE_TARGET_ERROR)
  }
}

function candidateUrlMatchesTarget(rawCandidateUrl: string, rawTargetUrl: string): boolean {
  if (!rawCandidateUrl || !rawTargetUrl) return false
  return (
    normalizeUrlForMatch(rawCandidateUrl) === normalizeUrlForMatch(rawTargetUrl) ||
    rawCandidateUrl === rawTargetUrl
  )
}

function tabScopedTargetIds(
  context: SolAgentHostBrowserHarnessContext | undefined,
  options: BrowserHarnessTargetResolverOptions = {},
): Array<{ id: number; requireUrlMatch: boolean }> {
  const targets: Array<{ id: number; requireUrlMatch: boolean }> = []
  const seen = new Set<number>()
  const add = (id: number | null, requireUrlMatch: boolean) => {
    if (id === null || seen.has(id)) return
    seen.add(id)
    targets.push({ id, requireUrlMatch })
  }

  const currentTabId = parseWebContentsId(context?.currentBrowserTab?.tabId)
  const currentTabHasUrl = typeof context?.currentBrowserTab?.url === 'string' &&
    context.currentBrowserTab.url.trim().length > 0
  const requireCurrentTabUrlMatch = options.requireCurrentTabUrlMatch === true || currentTabHasUrl
  add(currentTabId, requireCurrentTabUrlMatch)
  add(
    parseWebContentsId(context?.identity?.browserTabId),
    currentTabId === null || requireCurrentTabUrlMatch,
  )

  return targets
}

export function findBrowserHarnessTargetCandidateByTabId<T extends BrowserHarnessTargetCandidate>(
  context: SolAgentHostBrowserHarnessContext | undefined,
  candidates: readonly T[],
  options: BrowserHarnessTargetResolverOptions = {},
): T | null {
  if (!options.allowDisallowedInitialTarget) {
    assertBrowserHarnessTargetAllowed(context)
  }

  const targetUrl = browserHarnessTargetUrl(context)
  for (const { id, requireUrlMatch } of tabScopedTargetIds(context, options)) {
    const candidate = candidates.find((entry) => entry.id === id && !entry.isDestroyed())
    if (!candidate) continue

    const rawUrl = candidateUrl(candidate)
    if (!options.allowDisallowedInitialTarget && isBrowserHarnessDisallowedTargetUrl(rawUrl)) {
      continue
    }
    if (requireUrlMatch && targetUrl && !candidateUrlMatchesTarget(rawUrl, targetUrl)) {
      continue
    }

    return candidate
  }

  return null
}

export function findBrowserHarnessTargetCandidate<T extends BrowserHarnessTargetCandidate>(
  context: SolAgentHostBrowserHarnessContext | undefined,
  candidates: readonly T[],
  options: BrowserHarnessTargetResolverOptions = {},
): T | null {
  if (!options.allowDisallowedInitialTarget) {
    assertBrowserHarnessTargetAllowed(context)
  }
  const tabScopedCandidate = findBrowserHarnessTargetCandidateByTabId(context, candidates, options)
  if (tabScopedCandidate) return tabScopedCandidate

  const targetUrl = browserHarnessTargetUrl(context)
  const normalizedTarget = normalizeUrlForMatch(targetUrl)
  if (!normalizedTarget) return null

  let exactUrlMatch: T | null = null
  let pathPrefixMatch: T | null = null
  let originMatch: T | null = null
  let targetOrigin = ''
  let targetPathname = ''
  let allowHierarchicalUrlFallback = false

  try {
    const parsedTarget = new URL(targetUrl)
    targetOrigin = parsedTarget.origin
    targetPathname = parsedTarget.pathname
    allowHierarchicalUrlFallback = parsedTarget.protocol === 'http:' || parsedTarget.protocol === 'https:'
  } catch {
    // Keep only exact normalized matching for non-URL values.
  }

  for (const candidate of candidates) {
    if (candidate.isDestroyed()) continue

    const rawUrl = candidateUrl(candidate)
    const normalizedCandidate = normalizeUrlForMatch(rawUrl)
    if (!normalizedCandidate) continue
    if (normalizedCandidate === normalizedTarget) return candidate
    if (!exactUrlMatch && rawUrl === targetUrl) exactUrlMatch = candidate

    if (!targetOrigin || !allowHierarchicalUrlFallback) continue
    try {
      const parsedCandidate = new URL(rawUrl)
      if (parsedCandidate.origin !== targetOrigin) continue
      const targetPathPrefix = targetPathname.endsWith('/')
        ? targetPathname
        : `${targetPathname}/`
      if (
        targetPathname &&
        (parsedCandidate.pathname === targetPathname ||
          parsedCandidate.pathname.startsWith(targetPathPrefix))
      ) {
        pathPrefixMatch ??= candidate
      }
      originMatch ??= candidate
    } catch {
      // Ignore malformed candidate URLs.
    }
  }

  return exactUrlMatch ?? pathPrefixMatch ?? originMatch
}
