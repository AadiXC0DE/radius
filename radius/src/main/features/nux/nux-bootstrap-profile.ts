import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'
import { nuxProfileDebug } from './nux-profile-debug'
import type { BrowserShellSpace } from '@shared/profiles/spaces'
import type { BrowserShellPersistedTabEntry, BrowserShellProfileTabSessionSnapshot, BrowserShellTabSessionSnapshot } from '@shared/tabs/tab-session'
import { readRadiusCoreSurfaceInstanceFromMetadata } from '@shared/radius-core-surfaces/surface-metadata'
import { parseRadiusCoreSurfaceFromUrl } from '@shared/radius-core-surfaces/urls'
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

/** The fresh setup runtime is hidden behind native onboarding. It must not
 * start an interactive Chat page: restoring focus after a system sheet can
 * otherwise send input into the temporary Profile before the import handoff.
 * Existing sessions (including real chats on a resumed setup) are untouched. */
export function nuxInitialBrowserSession(
  saved: BrowserShellTabSessionSnapshot | undefined,
  owner: Pick<BrowserShellProfileRecord, 'id' | 'createdAtMs'> | null | undefined,
  profile: BrowserShellProfileRecord | null | undefined,
): BrowserShellTabSessionSnapshot | undefined {
  if (saved) return saved
  if (!owner || !profile || owner.id !== profile.id || owner.createdAtMs !== profile.createdAtMs) return undefined
  return { version: 3, tabs: [{ id: 'nux-bootstrap-blank', url: 'about:blank' }],
    groups: [], activeTabId: 'nux-bootstrap-blank' }
}

/** Diagnose disposal decisions without logging URLs, queries or chat IDs. */
function bootstrapHistoryKind(value: string): string {
  if (isBlankBootstrapTabUrl(value)) return 'blank'
  try {
    const url = new URL(value)
    const surface = parseRadiusCoreSurfaceFromUrl(url)
    if (surface && ['chat', 'newtab'].includes(surface.surfaceName)) return 'chat-with-content-or-unknown-parameters'
    return ['http:', 'https:'].includes(url.protocol) ? 'web' : 'other'
  } catch { return 'invalid' }
}

function isBlankBootstrapTabUrl(value: string): boolean {
  if (value === 'about:blank') return true
  try {
    const url = new URL(value)
    // The current new-tab surface is chat, with presentation-only parameters.
    // Conversations, drafts, hashes and unknown routes are not disposable.
    // Native navigation history can retain the extension-backed spelling of
    // the exact same blank Core surface. Do not treat arbitrary extensions or
    // broad chrome:// aliases as disposable browsing history.
    const surface = parseRadiusCoreSurfaceFromUrl(url)
    const blankSurface = surface && ['chat', 'newtab'].includes(surface.surfaceName)
    const legacyNewtab = url.protocol === 'radius:' && url.hostname === 'newtab'
      && (url.pathname === '' || url.pathname === '/')
    return Boolean(blankSurface || legacyNewtab)
      && !url.username && !url.password && !url.port && !url.hash
      && [...url.searchParams.keys()].every(key => presentationParameters.has(key))
  } catch { return false }
}

function recordWithOnlyKeys(value: unknown, keys: readonly string[]): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  return Object.keys(record).every(key => keys.includes(key)) ? record : null
}

/** Native blank tabs carry routing identity even before the user does anything.
 * Allow only that known envelope, not arbitrary metadata on a blank URL. */
function isBlankBootstrapMetadata(metadata: unknown, profileId?: string): boolean {
  if (metadata == null) return true
  const root = recordWithOnlyKeys(metadata, ['radius'])
  const radius = recordWithOnlyKeys(root?.radius, ['coreSurface', 'tabExtras'])
  if (!radius || !Object.keys(radius).length) return false
  if ('coreSurface' in radius) {
    const core = recordWithOnlyKeys(radius.coreSurface, ['schemaVersion', 'extensionId', 'surfaceName', 'url'])
    const surface = readRadiusCoreSurfaceInstanceFromMetadata(metadata)
    if (!core || !surface || !['chat', 'newtab'].includes(surface.surfaceName)
      || typeof core.url !== 'string' || !isBlankBootstrapTabUrl(core.url)) return false
  }
  if ('tabExtras' in radius) {
    const extras = recordWithOnlyKeys(radius.tabExtras, ['profileId'])
    if (!extras || !profileId || extras.profileId !== profileId) return false
  }
  return true
}

/** Shared placeholder classification for cleanup and the no-import appearance preview. */
export function isBlankNuxBootstrapTab(tab: BrowserShellPersistedTabEntry, profileId?: string): boolean {
  return isBlankBootstrapTabUrl(tab.url) && !tab.pinned && !tab.groupId && isBlankBootstrapMetadata(tab.metadata, profileId)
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
  nuxProfileDebug('eligibility', () => ({
    candidate, profileId: profile?.id, profileCreatedAtMs: profile?.createdAtMs, activeProfileId, importedProfileIds,
    profileFlags: profile ? { imported: !!profile.importedFrom, summary: !!profile.importSummary,
      private: !!profile.offTheRecord, defaultName: profile.name === 'Default', avatar: !!profile.avatar } : null,
    spaces: spaces.map(space => ({ id: space.id, profileId: space.profileId, createdAtMs: space.createdAtMs,
      defaultName: space.name === 'Default', look: !!space.look, icon: !!space.icon, imported: !!space.importOrigin })),
    sessionWindows: sessions?.windows.map(window => ({ id: window.id, groupCount: window.groups.length,
      tabs: window.tabs.map(tab => ({ id: tab.id, blank: isBlankNuxBootstrapTab(tab, profile?.id),
        blankUrl: isBlankBootstrapTabUrl(tab.url), pinned: !!tab.pinned, grouped: !!tab.groupId,
        metadata: tab.metadata != null, historyCount: tab.navigationHistory?.entries.length ?? 0,
        historyKinds: (tab.navigationHistory?.entries ?? []).map(entry => bootstrapHistoryKind(entry.url)),
        nonblankHistory: (tab.navigationHistory?.entries ?? []).some(entry => !isBlankBootstrapTabUrl(entry.url)) })) })) ?? null,
  }))
  if (!candidate || !profile || profile.id !== candidate.id || profile.createdAtMs !== candidate.createdAtMs
    || profile.importedFrom || profile.importSummary || profile.offTheRecord
    || profile.name !== 'Default' || profile.avatar
    || !activeProfileId || activeProfileId === profile.id || !importedProfileIds.includes(activeProfileId)) return false
  if (spaces.length > 1 || spaces.some(space => space.id !== profile.id || space.profileId !== profile.id
    || space.createdAtMs !== candidate.createdAtMs || space.name !== 'Default' || space.look || space.icon || space.importOrigin)) return false
  return (sessions?.windows ?? []).every(window => window.groups.length === 0 &&
    window.tabs.every(tab => isBlankNuxBootstrapTab(tab, profile.id)))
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
