import type { WebContents } from 'electron'

import type { SolAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'

import { getAllTrackedWebContents } from '../session/web-contents-tracker.ts'

import {
  assertBrowserHarnessTargetAllowed,
  browserHarnessTargetUrl,
  findBrowserHarnessTargetCandidateByTabId,
  findBrowserHarnessTargetCandidate,
  isBrowserHarnessDisallowedTargetUrl,
} from './target-resolver.ts'

export { getAllTrackedWebContents } from '../session/web-contents-tracker.ts'

const resolvedTargetByContext = new Map<string, number>()
const agentSelectedTargetByContext = new Map<string, number>()
// Agent-selected target keyed by conversation rather than turn. The two maps
// above are turn-scoped and wiped by clearBrowserHarnessTargetCacheForTurn at
// turn end; in full-screen chat there is no real currentBrowserTab to
// re-resolve from, so without a conversation-durable handle the next turn's
// browser_run/navigate strands the agent and opens a fresh bare-newtab Agent
// Tab. This map lets the explicitly opened/claimed agent target survive across
// turns. It self-heals: getCachedTarget drops entries whose WebContents is gone.
const agentTargetByConversation = new Map<string, number>()

function cacheKeyMatchesTurn(cacheKey: string, turnId: string): boolean {
  const tabMarker = ':tab:'
  const tabIndex = cacheKey.lastIndexOf(tabMarker)
  if (tabIndex <= 0) return false
  const prefix = cacheKey.slice(0, tabIndex)
  const sessionIndex = prefix.lastIndexOf(':')
  return sessionIndex >= 0 && prefix.slice(sessionIndex + 1) === turnId
}

export function getTargetCacheKey(context: SolAgentHostBrowserHarnessContext | undefined): string | null {
  const identity = context?.identity
  const scope = identity?.scopeId ?? identity?.profileId ?? identity?.projectPath ?? identity?.persistenceRootPath ?? 'default'
  const session = context?.controlLease?.turnId ?? identity?.sessionId ?? identity?.conversationId ?? 'session'
  const tab = context?.currentBrowserTab?.tabId ?? identity?.browserTabId
  if (tab === undefined || tab === null || tab === '') return null
  return `${scope}:${session}:tab:${String(tab)}`
}

/**
 * Conversation-scoped key for the durable agent-selected target. Unlike
 * getTargetCacheKey this omits the turnId and currentBrowserTab so it stays
 * stable across turns for the lifetime of a conversation.
 */
function getConversationTargetCacheKey(context: SolAgentHostBrowserHarnessContext | undefined): string | null {
  const identity = context?.identity
  const scope = identity?.scopeId ?? identity?.profileId ?? identity?.projectPath ?? identity?.persistenceRootPath ?? 'default'
  const conversation = identity?.conversationId ?? identity?.sessionId
  if (!conversation) return null
  return `${scope}:conversation:${conversation}`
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
  const conversationKey = getConversationTargetCacheKey(context)
  if (conversationKey) {
    agentTargetByConversation.set(conversationKey, webContentsId)
  }
}

export function clearAgentSelectedTargetWebContents(
  context: SolAgentHostBrowserHarnessContext | undefined,
): void {
  const cacheKey = getTargetCacheKey(context)
  if (cacheKey) {
    agentSelectedTargetByContext.delete(cacheKey)
  }
  const conversationKey = getConversationTargetCacheKey(context)
  if (conversationKey) {
    agentTargetByConversation.delete(conversationKey)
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

  // Full-screen chat: the turn-scoped caches are wiped at each turn's end and
  // there is no real currentBrowserTab to re-resolve from. Fall back to the
  // conversation-durable agent target the agent opened/claimed earlier so a
  // follow-up turn reuses it instead of stranding on the chat page (which would
  // make browser_run spin up a fresh bare-newtab Agent Tab). This must run
  // BEFORE findBrowserHarnessTargetCandidateByTabId below, which asserts the
  // target is allowed and throws on the chat page — that throw would otherwise
  // escape this function before the fallback is reached. Gated on the chat-page
  // URL so side-chat (which has a real currentBrowserTab) is unaffected.
  if (isBrowserHarnessDisallowedTargetUrl(browserHarnessTargetUrl(context))) {
    const persisted = getCachedTarget(
      candidates,
      getConversationTargetCacheKey(context),
      agentTargetByConversation,
    )
    if (persisted && !isBrowserHarnessDisallowedTargetUrl(persisted.getURL())) {
      if (cacheKey) {
        agentSelectedTargetByContext.set(cacheKey, persisted.id)
        resolvedTargetByContext.set(cacheKey, persisted.id)
      }
      return persisted
    }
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
