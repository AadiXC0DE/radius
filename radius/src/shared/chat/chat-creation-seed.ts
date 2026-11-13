import { isChatPageUrl, parseChatPageUrl, parseSubagentPageUrl } from './chat-url'
import { readChatPageContextSeedFromUrl } from './chat-page-context'
import { isNewtabUrl } from '../internal-pages/urls'

const PARAM = 'radiusChatCreation'

/** Presentation only. Filesystem authority stays in native tab metadata.
 * Never store this destination-specific record in the shared newtab cache. */
export interface ChatCreationSeed {
  version: 1
  generation: string
  /** The runtime presentation is tab-local until its host snapshot arrives. */
  runtimeInherited?: boolean
  project: { label: string; scopeKey: string; workspaceKind?: 'project' | 'worktree'; status?: 'ready' | 'creating' | 'failed' | 'deleting' } | null
  branch: string | null
  /** A successful lookup may confirm no selected branch (for example detached HEAD). */
  branchResolved?: boolean
  defaultBrowserPrompt: 'visible' | 'dismissed' | 'unknown'
}

export function isChatCreationUrl(url: string): boolean {
  if (isNewtabUrl(url)) return true
  if (!isChatPageUrl(url) || parseSubagentPageUrl(url)) return false
  // Only a fresh page-context split has a conversation id at birth. Opening
  // an existing conversation/subagent must retain its transcript presentation.
  return !parseChatPageUrl(url) || Boolean(readChatPageContextSeedFromUrl(url))
}

export function readChatCreationSeed(rawUrl: string): ChatCreationSeed | null {
  try {
    // Boot can consume the page-context fragment before this module loads.
    // Eligibility is checked when writing; reading the birth record does not
    // depend on another one-shot fragment still being present.
    if ((!isChatPageUrl(rawUrl) && !isNewtabUrl(rawUrl)) || parseSubagentPageUrl(rawUrl)) return null
    const raw = new URL(rawUrl).searchParams.get(PARAM)
    if (!raw || raw.length > 8192) return null
    const seed = JSON.parse(raw) as ChatCreationSeed
    if (seed.version !== 1 || typeof seed.generation !== 'string' || !/^[\w:-]{1,100}$/.test(seed.generation)
      || (seed.runtimeInherited !== undefined && typeof seed.runtimeInherited !== 'boolean')
      || (seed.branchResolved !== undefined && typeof seed.branchResolved !== 'boolean')
      || !['visible', 'dismissed', 'unknown'].includes(seed.defaultBrowserPrompt)
      || (seed.branch !== null && (typeof seed.branch !== 'string' || seed.branch.length > 1024))
      || (seed.project !== null && (!seed.project || typeof seed.project.label !== 'string'
        || typeof seed.project.scopeKey !== 'string' || !/^[0-9a-f]{8}$/.test(seed.project.scopeKey)
        || !seed.project.label.trim() || seed.project.label.length > 1024
        || (seed.project.workspaceKind !== undefined && !['project', 'worktree'].includes(seed.project.workspaceKind))
        || (seed.project.status !== undefined && !['ready', 'creating', 'failed', 'deleting'].includes(seed.project.status))))) return null
    return { version: 1, generation: seed.generation,
      ...(seed.runtimeInherited ? { runtimeInherited: true } : {}),
      ...(seed.branchResolved !== undefined ? { branchResolved: seed.branchResolved } : {}),
      project: seed.project ? { label: seed.project.label, scopeKey: seed.project.scopeKey,
        ...(seed.project.workspaceKind ? { workspaceKind: seed.project.workspaceKind } : {}),
        ...(seed.project.status ? { status: seed.project.status } : {}) } : null,
      branch: seed.project ? seed.branch : null, defaultBrowserPrompt: seed.defaultBrowserPrompt }
  } catch { return null }
}

export function withChatCreationSeed(rawUrl: string, seed: ChatCreationSeed): string {
  if (!isChatCreationUrl(rawUrl)) return rawUrl
  const url = new URL(rawUrl)
  url.searchParams.set(PARAM, JSON.stringify(seed))
  return url.toString()
}

export function stripChatCreationSeed(rawUrl: string): string {
  const url = new URL(rawUrl)
  url.searchParams.delete(PARAM)
  return url.toString()
}

export function creationBranchLabel(seed: ChatCreationSeed | null): string | null {
  if (!seed?.project) return null
  if (seed.project.status === 'creating') return 'Loading'
  if (seed.project.status === 'failed' || seed.project.status === 'deleting') return 'Branch unavailable'
  return seed.branch ?? (seed.branchResolved ? 'Choose a branch' : 'Loading')
}

/** Identity comparison only; never an authorization token or telemetry value. */
export function chatCreationScopeKey(path: string): string {
  let hash = 0x811c9dc5
  for (const character of path.replace(/\\/g, '/').replace(/\/+$/, '')) {
    hash ^= character.charCodeAt(0)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}
