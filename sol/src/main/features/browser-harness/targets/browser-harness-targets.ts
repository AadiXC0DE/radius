import { app, webContents, type WebContents } from 'electron'

import type { SolAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'

import {
  assertBrowserHarnessTargetAllowed,
  findBrowserHarnessTargetCandidateByTabId,
  findBrowserHarnessTargetCandidate,
  isBrowserHarnessDisallowedTargetUrl,
} from './target-resolver.ts'

type TrackedWebContents = {
  wc: WebContents
  destroyed: boolean
}

let lifecycleInstalled = false
const trackedWebContents = new Map<number, TrackedWebContents>()
const resolvedTargetByContext = new Map<string, number>()
const agentSelectedTargetByContext = new Map<string, number>()

function cacheKeyMatchesTurn(cacheKey: string, turnId: string): boolean {
  const tabMarker = ':tab:'
  const tabIndex = cacheKey.lastIndexOf(tabMarker)
  if (tabIndex <= 0) return false
  const prefix = cacheKey.slice(0, tabIndex)
  const sessionIndex = prefix.lastIndexOf(':')
  return sessionIndex >= 0 && prefix.slice(sessionIndex + 1) === turnId
}

function installWebContentsLifecycleTracker(): void {
  if (lifecycleInstalled) return
  lifecycleInstalled = true
  app.on('web-contents-created', (_event, wc) => {
    trackedWebContents.set(wc.id, { wc, destroyed: false })
    wc.once('destroyed', () => {
      const tracked = trackedWebContents.get(wc.id)
      if (tracked) tracked.destroyed = true
    })
  })
}

export function getAllTrackedWebContents(): WebContents[] {
  installWebContentsLifecycleTracker()
  const seen = new Set<number>()
  const candidates: WebContents[] = []

  for (const wc of webContents.getAllWebContents()) {
    seen.add(wc.id)
    candidates.push(wc)
  }

  for (const entry of trackedWebContents.values()) {
    if (entry.destroyed || seen.has(entry.wc.id)) continue
    seen.add(entry.wc.id)
    candidates.push(entry.wc)
  }

  return candidates
}

export function getTargetCacheKey(context: SolAgentHostBrowserHarnessContext | undefined): string | null {
  const identity = context?.identity
  const scope = identity?.scopeId ?? identity?.profileId ?? identity?.projectPath ?? identity?.persistenceRootPath ?? 'default'
  const session = context?.controlLease?.turnId ?? identity?.sessionId ?? identity?.conversationId ?? 'session'
  const tab = context?.currentBrowserTab?.tabId ?? identity?.browserTabId
  if (tab === undefined || tab === null || tab === '') return null
  return `${scope}:${session}:tab:${String(tab)}`
}

export function rememberResolvedTargetWebContents(
  context: SolAgentHostBrowserHarnessContext | undefined,
  webContentsId: number,
): void {
  const cacheKey = getTargetCacheKey(context)
  if (cacheKey) {
    resolvedTargetByContext.set(cacheKey, webContentsId)
  }
}

export function rememberClaimedTargetWebContents(
  context: SolAgentHostBrowserHarnessContext | undefined,
  webContentsId: number,
): void {
  rememberAgentSelectedTargetWebContents(context, webContentsId)
}

export function rememberAgentSelectedTargetWebContents(
  context: SolAgentHostBrowserHarnessContext | undefined,
  webContentsId: number,
): void {
  const cacheKey = getTargetCacheKey(context)
  if (cacheKey) {
    agentSelectedTargetByContext.set(cacheKey, webContentsId)
    resolvedTargetByContext.set(cacheKey, webContentsId)
  }
}

export function clearAgentSelectedTargetWebContents(
  context: SolAgentHostBrowserHarnessContext | undefined,
): void {
  const cacheKey = getTargetCacheKey(context)
  if (cacheKey) {
    agentSelectedTargetByContext.delete(cacheKey)
  }
}

export function clearBrowserHarnessTargetCacheForTurn(turnId: string | undefined): void {
  if (!turnId) return
  for (const key of resolvedTargetByContext.keys()) {
    if (cacheKeyMatchesTurn(key, turnId)) {
      resolvedTargetByContext.delete(key)
    }
  }
  for (const key of agentSelectedTargetByContext.keys()) {
    if (cacheKeyMatchesTurn(key, turnId)) {
      agentSelectedTargetByContext.delete(key)
    }
  }
}

export function getAgentSelectedTargetWebContentsId(
  context: SolAgentHostBrowserHarnessContext | undefined,
): number | null {
  const cacheKey = getTargetCacheKey(context)
  if (!cacheKey) return null
  const id = agentSelectedTargetByContext.get(cacheKey)
  return id !== undefined && Number.isSafeInteger(id) && id > 0 ? id : null
}

function getCachedTarget(
  candidates: WebContents[],
  key: string | null,
  cache = resolvedTargetByContext,
): WebContents | null {
  if (!key) return null
  const cachedId = cache.get(key)
  if (cachedId === undefined) return null

  const cached = candidates.find((candidate) => candidate.id === cachedId)
  if (!cached || cached.isDestroyed()) {
    cache.delete(key)
    return null
  }

  return cached
}

export function resolveTargetWebContents(
  context: SolAgentHostBrowserHarnessContext | undefined,
  options: { allowDisallowedInitialTarget?: boolean } = {},
): WebContents {
  const candidates = getAllTrackedWebContents()
  const cacheKey = getTargetCacheKey(context)

  const agentSelected = getCachedTarget(candidates, cacheKey, agentSelectedTargetByContext)
  if (agentSelected) {
    if (options.allowDisallowedInitialTarget || !isBrowserHarnessDisallowedTargetUrl(agentSelected.getURL())) {
      return agentSelected
    }
    if (cacheKey) agentSelectedTargetByContext.delete(cacheKey)
  }

  const tabScoped = findBrowserHarnessTargetCandidateByTabId(context, candidates, options)
  if (tabScoped) {
    if (cacheKey) {
      resolvedTargetByContext.set(cacheKey, tabScoped.id)
    }
    return tabScoped
  }

  const cached = getCachedTarget(candidates, cacheKey)
  if (cached) {
    if (options.allowDisallowedInitialTarget || !isBrowserHarnessDisallowedTargetUrl(cached.getURL())) {
      return cached
    }
    if (cacheKey) resolvedTargetByContext.delete(cacheKey)
  }

  if (!options.allowDisallowedInitialTarget) {
    assertBrowserHarnessTargetAllowed(context)
  }

  const resolved = findBrowserHarnessTargetCandidate(context, candidates, options)
  if (!resolved) {
    throw new Error('No active Sol browser tab could be resolved for the browser harness.')
  }
  if (cacheKey) {
    resolvedTargetByContext.set(cacheKey, resolved.id)
  }
  return resolved
}
