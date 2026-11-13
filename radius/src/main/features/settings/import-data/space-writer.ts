import { existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, basename, join } from 'node:path'
import { session, type ImportedFavicon } from 'electron'
import { isChromiumImportSource } from '@shared/profiles/import-sources'
import { createSourceFaviconLookup, faviconForImportedTab } from '@main/features/profiles/import/lib/source-favicon-maps'
import { ChromiumImportReader } from './chromium-reader'
import { ChromiumDestinationWriter } from './writer'
import { readDiaEncryptedTabTree } from '@main/features/profiles/import/dia-sqlcipher-tabs'
import { mergePinnedTabsByUrl } from '@main/features/profiles/import/browser-import-discovery'
import type { ImportContext } from './context'
import { getProfileRegistry } from '@main/features/profiles/registry/profile-registry'
import { runBrowserImport } from '@main/features/profiles/import/browser-import-orchestrator'
import { getSpaceRegistry } from '@main/features/profiles/registry/space-store'
import { readChromiumLastTabsSnapshot } from '@main/features/profiles/import/chromium-session-import'
import { readTabSessionProfile, writeTabSessionProfileSnapshot } from '@main/features/tabs/tab-session-store'
import { importedTabsSnapshotToTabSessionSnapshot } from '@shared/profiles/imported-tabs-session'
import { defaultSpaceLook } from '@shared/profiles/space-look'
import type {
  BrowserShellProfileRecord,
  DiscoveredBrowserImportProfile,
  BrowserImportSource,
} from '@shared/profiles/contracts'
import type { BrowserShellProfileWindowSession } from '@shared/tabs/tab-session'
import type { ImportJob } from './flow'
import { tabsForImport } from './plan'
import { diaSpaceLook } from './appearance'

const profiles = new WeakMap<ImportJob, BrowserShellProfileRecord>()
const spaces = new WeakMap<ImportJob, Map<string, string>>()

/** A space keeps its source profile's website sessions. Complete this stage
 * before publishing restorable tabs, so their first request carries cookies.
 * The flow tracks it separately: retrying sign-ins must not recreate spaces. */
export async function importSpaceProfileSession(job: ImportJob, context: ImportContext) {
  const profile = await ensureImportedProfile(job)
  if (!isChromiumImportSource(job.candidate.source)) return {
    label: 'Sign-ins', count: 0, warnings: [],
    notes: ['This source’s website sessions are not imported with its tabs.'],
  }
  const reader = new ChromiumImportReader(job.candidate.source, job.candidate.profilePath, context)
  const { batch, skipped } = await reader.read('cookies')
  const writer = new ChromiumDestinationWriter(session.fromPartition(profile.partition))
  try {
    const result = await writer.write(batch)
    return { ...result, label: 'Sign-ins', skipped: result.skipped + skipped,
      warnings: [...result.warnings, ...(skipped ? [`${skipped} sign-in records could not be read.`] : [])] }
  } finally { await writer.close() }
}

/** Registers a profile without selecting it, opening windows or restoring source tabs. */
export async function ensureImportedProfile(job: ImportJob): Promise<BrowserShellProfileRecord> {
  let profile = profiles.get(job)
  if (!profile) {
    const matching = getProfileRegistry().listProfiles().filter(candidate =>
      !candidate.offTheRecord && candidate.importedFromBrowser === job.candidate.source && candidate.importedFrom === job.candidate.profilePath)
    // Reuse a profile brought in earlier, without guessing between older duplicates.
    if (matching.length === 1) { profile = matching[0]; profiles.set(job, profile) }
  }
  if (!profile) {
    const original = job.candidate.data as
      | DiscoveredBrowserImportProfile
      | undefined
    const result = await runBrowserImport({
      profiles: [
        {
          name: original?.profileName ?? job.candidate.name,
          sourceBrowser: job.candidate.source as BrowserImportSource,
          sourceProfilePath: job.candidate.profilePath,
          sourceProfileName: original?.profileName ?? job.candidate.name,
          sourceUserDataPath: original?.userDataPath,
          importOptions: {
            tabs: false,
            tabGroups: false,
            cookies: false,
            passwords: false,
            bookmarks: false,
            history: false,
            autofill: false,
            creditCards: false,
            extensions: false,
            preferences: false,
            siteStorage: false,
            downloadHistory: false,
            favicons: false,
          },
        },
      ],
    })
    profile = result.profiles[0]?.profile ?? undefined
    if (!profile) throw new Error('Couldn’t create the destination profile.')
    profiles.set(job, profile)
  }
  return profile
}

export async function writeImportedSpaces(
  job: ImportJob,
  context: ImportContext,
): Promise<{ profile: BrowserShellProfileRecord; count: number; warnings: string[] }> {
  let candidates = job.spaces ?? [job.candidate]
  const hydrated: typeof candidates = []
  // Only hydrate encrypted Dia structure after Bring In, using the same key as credentials.
  for (const candidate of candidates) {
    if (
      candidate.source !== 'dia' ||
      !existsSync(join(candidate.profilePath, 'tabs.db'))
    ) {
      hydrated.push(candidate)
      continue
    }
    const original = candidate.data as
      | DiscoveredBrowserImportProfile
      | undefined
    const root = original?.userDataPath ?? dirname(candidate.profilePath)
    const tree = await readDiaEncryptedTabTree(
      root,
      basename(candidate.profilePath),
      await context.key('dia'),
    )
    const current = original?.pendingImportedTabsSnapshot ??
      readChromiumLastTabsSnapshot(candidate.profilePath) ?? {
        version: 1 as const,
        tabs: [],
        groups: [],
        activeTabIndex: null,
      }
    if (!tree) throw new Error('Dia’s tab database disappeared. Try bringing in the space again.')
    const sourceSpaces = original?.workspaceId
      ? tree.spaces.filter(space => space.id === original.workspaceId)
      : tree.spaces
    if (!sourceSpaces.length) throw new Error('The selected Dia space is no longer available.')
    for (const space of sourceSpaces) hydrated.push({
      ...candidate,
      id: space.id ? `${candidate.id}:space:${space.id}` : candidate.id,
      name: space.name || candidate.name,
      look: diaSpaceLook(space.theme),
      data: {
        ...original,
        profileName: original?.profileName ?? candidate.name,
        workspaceId: space.id,
        workspaceName: space.name || candidate.name,
        pendingImportedTabsSnapshot: mergePinnedTabsByUrl(current, space.snapshot),
      },
    })
  }
  candidates = hydrated

  const profile = await ensureImportedProfile(job)
  const warnings = new Set<string>()
  const faviconLookups = new Map<string, ReturnType<typeof createSourceFaviconLookup>>()
  const faviconEntries = new Map<string, ImportedFavicon>()
  // Encrypted Dia hydration supplies its own tab tree, bypassing discovery's
  // favicon adapter. Attach cached images to the final source-authoritative tree.
  candidates = candidates.map(candidate => {
    const original = candidate.data as DiscoveredBrowserImportProfile | undefined
    const snapshot = original?.pendingImportedTabsSnapshot ?? readChromiumLastTabsSnapshot(candidate.profilePath)
    if (!snapshot) return candidate
    let lookup = faviconLookups.get(candidate.profilePath)
    if (!lookup) {
      lookup = createSourceFaviconLookup({ browser: candidate.source, profilePath: candidate.profilePath, userDataPath: original?.userDataPath })
      faviconLookups.set(candidate.profilePath, lookup)
    }
    return { ...candidate, data: { ...original, pendingImportedTabsSnapshot: {
      ...snapshot, tabs: snapshot.tabs.map(tab => {
        const favicon = faviconForImportedTab(tab, lookup) ?? tab.favicons?.[0]
        if (!favicon) return tab
        const png = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(favicon)
        if (png) faviconEntries.set(tab.url, { pageUrl: tab.url, pngData: Buffer.from(png[1], 'base64') })
        return { ...tab, favicons: [favicon] }
      }),
    } } }
  })
  if (faviconEntries.size) {
    try {
      const result = await session.fromPartition(profile.partition).importFavicons([...faviconEntries.values()])
      if (!result.success || result.warnings.length) warnings.add('Some site icons could not be saved in the browser cache.')
    } catch { warnings.add('Site icons are included with the tabs, but could not be saved in the browser cache.') }
  }
  const registry = getSpaceRegistry()
  let mapped = spaces.get(job)
  if (!mapped) {
    mapped = new Map()
    spaces.set(job, mapped)
  }
  const windows: BrowserShellProfileWindowSession[] = []
  let count = 0
  for (const candidate of candidates) {
    let id = mapped.get(candidate.id)
    if (!id) {
      // A profile's default Space may already have a prepared blank runtime.
      // Publish a fresh Space and its native seed together, without yielding.
      id = registry.create({
        profileId: profile.id,
        name: candidate.name,
        color: 'blue',
      }).id
      mapped.set(candidate.id, id)
    }
    const look = candidate.look ?? defaultSpaceLook('blue')
    if (!candidate.look && candidate.color)
      look.colors = [{ hex: candidate.color, x: 0.38, y: 0.25 }]
    registry.update(id, {
      name: candidate.name,
      ...(candidate.icon ? { icon: candidate.icon } : {}),
      ...(candidate.look || candidate.color ? { look } : {}),
    })
    const original = candidate.data as
      | DiscoveredBrowserImportProfile
      | undefined
    registry.recordImportOrigin(id, {
      browser: candidate.source,
      profileName: original?.sourceProfileName ?? original?.profileName ?? candidate.name,
      profileKey: createHash('sha256').update(`${candidate.source}\0${candidate.profilePath}`).digest('hex'),
      spaceName: original?.workspaceName ?? candidate.name,
      spaceId: original?.workspaceId || candidate.id,
      importedAt: Date.now(),
    })
    const snapshot = tabsForImport(
      original?.pendingImportedTabsSnapshot ??
        readChromiumLastTabsSnapshot(candidate.profilePath) ??
        undefined,
      job.includeOpenTabs,
    )
    for (const warning of snapshot?.warnings ?? []) warnings.add(warning)
    if (snapshot?.groups.some(group => group.parentId)) warnings.add('Nested folders are saved as separate groups. Their original parent links are retained.')
    const sections = new Set(snapshot?.tabs.map(tab => tab.sourceSection))
    if (sections.has('favorites') && sections.has('pinned')) warnings.add('Favorites and individual pinned tabs currently share Radius’s pinned section.')
    const native = importedTabsSnapshotToTabSessionSnapshot(snapshot)
    count += snapshot?.tabs.length ?? 0
    if (native) windows.push({
      id: `space:${encodeURIComponent(id)}:import`,
      updatedAt: Date.now(),
      tabs: native?.tabs ?? [],
      groups: native?.groups ?? [],
      activeTabId: native?.activeTabId ?? null,
      ...(native?.layout ? { layout: native.layout } : {}),
    })
  }
  const previous = readTabSessionProfile(profile.id, true)
  const importedIds = new Set(windows.map(window => window.id))
  if (
    windows.length > 0 && !writeTabSessionProfileSnapshot(profile.id, {
      version: 3,
      windows: [...(previous?.windows ?? []).filter(window => !importedIds.has(window.id)), ...windows],
      lastActiveWindowId: previous?.lastActiveWindowId ?? windows[0]?.id ?? null,
    })
  )
    throw new Error('Couldn’t save the imported spaces in the browser engine.')
  return { profile, count, warnings: [...warnings] }
}
