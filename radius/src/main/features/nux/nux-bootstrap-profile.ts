import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'
import type { BrowserShellSpace } from '@shared/profiles/spaces'
import type { BrowserShellPersistedTabEntry, BrowserShellProfileTabSessionSnapshot } from '@shared/tabs/tab-session'
import {
  NEWTAB_PRESENTATION_SEED_QUERY_PARAM,
  NEWTAB_PRESENTATION_COLOR_QUERY_PARAM,
  NEWTAB_PRESENTATION_PRIVATE_QUERY_PARAM,
} from '@shared/internal-pages/newtab-presentation-seed'

const presentationParameters = new Set([
  NEWTAB_PRESENTATION_SEED_QUERY_PARAM,
  NEWTAB_PRESENTATION_COLOR_QUERY_PARAM,
  NEWTAB_PRESENTATION_PRIVATE_QUERY_PARAM,
])

function isBlankBootstrapTabUrl(value: string): boolean {
  if (value === 'about:blank') return true
  try {
    const url = new URL(value)
    // The current new-tab surface is chat, with presentation-only parameters.
    // Conversations, drafts, hashes and unknown routes are not disposable.
    return url.protocol === 'radius:' && ['chat', 'newtab'].includes(url.hostname)
      && !url.username && !url.password && !url.port && !url.hash
      && (url.pathname === '' || url.pathname === '/')
      && [...url.searchParams.keys()].every(key => presentationParameters.has(key))
  } catch { return false }
}

/** Shared placeholder classification for cleanup and the no-import appearance preview. */
export function isBlankNuxBootstrapTab(tab: BrowserShellPersistedTabEntry): boolean {
  return isBlankBootstrapTabUrl(tab.url) && !tab.pinned && !tab.groupId && tab.metadata == null
    && (tab.navigationHistory?.entries ?? []).every(entry => isBlankBootstrapTabUrl(entry.url))
}

/** Only a Profile explicitly owned by first-run setup is eligible, including after restart.
 * Never infer ownership from the name "Default" or from an empty session. */
export function canRetireNuxBootstrapProfile(input: {
  candidate: Pick<BrowserShellProfileRecord, 'id' | 'createdAtMs'> | null
  profile: BrowserShellProfileRecord | null
  spaces: readonly BrowserShellSpace[]
  sessions: BrowserShellProfileTabSessionSnapshot | null
  importedProfileIds: readonly string[]
  activeProfileId: string | null
}): boolean {
  const { candidate, profile, spaces, sessions, importedProfileIds, activeProfileId } = input
  if (!candidate || !profile || profile.id !== candidate.id || profile.createdAtMs !== candidate.createdAtMs
    || profile.importedFrom || profile.importSummary || profile.offTheRecord
    || profile.name !== 'Default' || profile.avatar
    || !activeProfileId || activeProfileId === profile.id || !importedProfileIds.includes(activeProfileId)) return false
  if (spaces.length > 1 || spaces.some(space => space.id !== profile.id || space.profileId !== profile.id
    || space.createdAtMs !== candidate.createdAtMs || space.name !== 'Default' || space.look || space.icon || space.importOrigin)) return false
  return (sessions?.windows ?? []).every(window => window.groups.length === 0 && window.tabs.every(isBlankNuxBootstrapTab))
}

/** The caller uses native close-member semantics, preserving the imported
 * window, before removing any catalog entry. No partition data is deleted. */
export async function retireNuxBootstrapProfile(deps: {
  eligible: () => boolean
  close: () => Promise<boolean>
  unregister: () => void
}): Promise<boolean> {
  if (!deps.eligible() || !await deps.close()) return false
  if (!deps.eligible()) return false
  deps.unregister()
  return true
}
