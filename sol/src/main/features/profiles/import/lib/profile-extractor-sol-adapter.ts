import type {
  BrowserDiscoveryResult,
  ExtractableBrowser,
  ExtractedProfileCandidate,
  ExtractedTabsSnapshot,
  ProfileExtractorSurface,
  ProfileExtractorWarning,
} from '@inspector/profile-extractor'
import type {
  BrowserImportAvailability,
  BrowserImportSource,
  BrowserImportSurface,
  BrowserShellImportedTabsSnapshot,
  BrowserShellProfileImportStores,
  DiscoveredBrowserImportProfile,
  DiscoverBrowserImportsResult,
  ImportBrowserProfileInput,
} from '@shared/profiles/contracts'
import {
  createSourceFaviconLookup,
  faviconForImportedTab,
  type SourceFaviconContext,
} from './source-favicon-maps.ts'

type SolImportInputOptions =
  | BrowserShellProfileImportStores
  | {
      importOptions?: BrowserShellProfileImportStores
      safariArchivePath?: string
    }

type SolImportInputSettings = {
  importOptions?: BrowserShellProfileImportStores
  safariArchivePath?: string
}

const PROFILE_EXTRACTOR_BROWSER_TO_SOL_SOURCE = {
  arc: 'arc',
  dia: 'dia',
  chrome: 'chrome',
  safari: 'safari',
} satisfies Record<ExtractableBrowser, BrowserImportSource>

const PROFILE_EXTRACTOR_SURFACE_TO_SOL_SURFACE = {
  tabs: 'tabs',
  tabGroups: 'tabGroups',
  bookmarks: 'bookmarks',
  history: 'history',
  downloadHistory: 'downloadHistory',
  cookies: 'cookies',
  passwords: 'passwords',
  creditCards: 'creditCards',
  autofill: 'autofill',
  preferences: 'preferences',
  favicons: 'favicons',
  siteStorage: 'siteStorage',
  extensions: 'extensions',
} satisfies Partial<Record<ProfileExtractorSurface, BrowserImportSurface>>

function isSolImportInputSettings(value: SolImportInputOptions | undefined): value is SolImportInputSettings {
  return Boolean(value && ('importOptions' in value || 'safariArchivePath' in value))
}

export function toSolBrowserImportSource(browser: ExtractableBrowser): BrowserImportSource {
  return PROFILE_EXTRACTOR_BROWSER_TO_SOL_SOURCE[browser]
}

export function toSolBrowserImportSurface(surface: ProfileExtractorSurface): BrowserImportSurface | null {
  return PROFILE_EXTRACTOR_SURFACE_TO_SOL_SURFACE[surface] ?? null
}

export function formatProfileExtractorWarning(warning: ProfileExtractorWarning): string {
  return warning.code ? `${warning.code}: ${warning.message}` : warning.message
}

function toSolSupportedSurfaces(surfaces: readonly ProfileExtractorSurface[]): BrowserImportSurface[] {
  const mappedSurfaces: BrowserImportSurface[] = []
  const seen = new Set<BrowserImportSurface>()

  for (const surface of surfaces) {
    const solSurface = toSolBrowserImportSurface(surface)
    if (!solSurface || seen.has(solSurface)) continue
    seen.add(solSurface)
    mappedSurfaces.push(solSurface)
  }

  return mappedSurfaces
}

function toSolAvailability(availability: ExtractedProfileCandidate['availability']): BrowserImportAvailability[] {
  return availability.flatMap((entry) => {
    const surface = toSolBrowserImportSurface(entry.surface)
    if (!surface) return []

    return [{
      surface,
      available: entry.available,
      ...(entry.requiresUserConsent ? { requiresUserConsent: true } : {}),
      ...(entry.warning ? { warning: entry.warning } : {}),
    }]
  })
}

export function toSolImportedTabsSnapshot(
  snapshot: ExtractedTabsSnapshot | null | undefined,
  faviconContext: SourceFaviconContext = {},
): BrowserShellImportedTabsSnapshot | undefined {
  if (!snapshot) return undefined

  const faviconLookup = createSourceFaviconLookup(faviconContext)
  const splits = snapshot.splits?.map((split) => ({
    id: split.id,
    axis: split.axis,
    tabIndexes: [...split.tabIndexes],
    ...(split.sizes ? { sizes: [...split.sizes] } : {}),
    ...(split.activeTabIndex !== undefined ? { activeTabIndex: split.activeTabIndex } : {}),
  }))

  return {
    version: 1,
    tabs: snapshot.tabs.map((tab) => {
      const favicon = faviconForImportedTab(tab, faviconLookup)
      return {
        url: tab.url,
        ...(tab.title ? { title: tab.title } : {}),
        ...(tab.sourceId ? { sourceId: tab.sourceId } : {}),
        ...(tab.groupId ? { groupId: tab.groupId } : {}),
        ...(tab.pinned ? { pinned: true } : {}),
        ...(favicon ? { favicons: [favicon] } : {}),
      }
    }),
    groups: snapshot.groups.map((group) => ({
      id: group.id,
      name: group.name,
      collapsed: group.collapsed,
      createdAt: group.createdAt,
      ...(group.pinned ? { pinned: true } : {}),
      tabIndexes: [...group.tabIndexes],
    })),
    ...(splits && splits.length > 0 ? { splits } : {}),
    activeTabIndex: snapshot.activeTabIndex,
  }
}

export function toSolDiscoveredBrowserImportProfile(
  profile: ExtractedProfileCandidate,
): DiscoveredBrowserImportProfile {
  const pendingImportedTabsSnapshot = toSolImportedTabsSnapshot(profile.pendingTabsSnapshot, {
    browser: profile.browser,
    profilePath: profile.profilePath,
    userDataPath: profile.userDataPath,
  })

  return {
    id: profile.id,
    browser: toSolBrowserImportSource(profile.browser),
    browserName: profile.browserName,
    profileName: profile.profileName,
    ...(profile.profileDetail ? { profileDetail: profile.profileDetail } : {}),
    profilePath: profile.profilePath,
    ...(profile.userDataPath ? { userDataPath: profile.userDataPath } : {}),
    ...(profile.workspaceId ? { workspaceId: profile.workspaceId } : {}),
    ...(profile.workspaceName ? { workspaceName: profile.workspaceName } : {}),
    ...(profile.isWorkspaceProfile ? { isWorkspaceProfile: true } : {}),
    ...(pendingImportedTabsSnapshot ? { pendingImportedTabsSnapshot } : {}),
    supportedSurfaces: toSolSupportedSurfaces(profile.supportedSurfaces),
    availability: toSolAvailability(profile.availability),
    warnings: profile.warnings.map(formatProfileExtractorWarning),
  }
}

export function toSolDiscoverBrowserImportsResult(
  discovery: BrowserDiscoveryResult,
): DiscoverBrowserImportsResult {
  return {
    profiles: discovery.profiles.map(toSolDiscoveredBrowserImportProfile),
    warnings: discovery.warnings.map(formatProfileExtractorWarning),
  }
}

export function toSolImportBrowserProfileInput(
  profile: ExtractedProfileCandidate,
  options?: SolImportInputOptions,
): ImportBrowserProfileInput {
  const settings = isSolImportInputSettings(options)
    ? options
    : { importOptions: options }
  const sourceBrowser = toSolBrowserImportSource(profile.browser)
  const importOptions = settings.importOptions
  const safariArchivePath = settings.safariArchivePath
  const sourceProfilePath = sourceBrowser === 'safari' && safariArchivePath
    ? safariArchivePath
    : profile.profilePath
  const pendingImportedTabsSnapshot = toSolImportedTabsSnapshot(profile.pendingTabsSnapshot, {
    browser: sourceBrowser,
    profilePath: profile.profilePath,
    userDataPath: profile.userDataPath,
  })

  return {
    sourceBrowser,
    sourceProfilePath,
    ...(profile.userDataPath
      ? { sourceUserDataPath: profile.userDataPath }
      : sourceBrowser === 'safari' && safariArchivePath
        ? { sourceUserDataPath: profile.profilePath }
        : {}),
    sourceProfileName: profile.profileName,
    ...(profile.workspaceId ? { sourceWorkspaceId: profile.workspaceId } : {}),
    ...(profile.workspaceName ? { sourceWorkspaceName: profile.workspaceName } : {}),
    ...(importOptions ? { importOptions } : {}),
    ...(pendingImportedTabsSnapshot ? { pendingImportedTabsSnapshot } : {}),
  }
}
