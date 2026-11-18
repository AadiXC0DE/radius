import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'
import type { BrowserShellSpace } from '@shared/profiles/spaces'
import type { BrowserShellProfileTabSessionSnapshot } from '@shared/tabs/tab-session'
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

/** Only a Profile allocated by this process for first-run setup is eligible.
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
  if (spaces.length !== 1 || spaces[0].id !== profile.id || spaces[0].profileId !== profile.id
    || spaces[0].name !== 'Default' || spaces[0].look || spaces[0].icon || spaces[0].importOrigin) return false
  return (sessions?.windows ?? []).every(window => window.groups.length === 0 && window.tabs.every(tab =>
    isBlankBootstrapTabUrl(tab.url) && !tab.pinned && !tab.groupId && tab.metadata == null
      && (tab.navigationHistory?.entries ?? []).every(entry => isBlankBootstrapTabUrl(entry.url))))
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
