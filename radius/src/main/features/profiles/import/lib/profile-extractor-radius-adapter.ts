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

type RadiusImportInputOptions =
  | BrowserShellProfileImportStores
  | {
      importOptions?: BrowserShellProfileImportStores
      safariArchivePath?: string
    }

type RadiusImportInputSettings = {
  importOptions?: BrowserShellProfileImportStores
  safariArchivePath?: string
}

const PROFILE_EXTRACTOR_BROWSER_TO_RADIUS_SOURCE = {
  arc: 'arc',
  dia: 'dia',
  chrome: 'chrome',
  safari: 'safari',
  brave: 'brave',
  firefox: 'firefox',
} satisfies Record<ExtractableBrowser, BrowserImportSource>

const PROFILE_EXTRACTOR_SURFACE_TO_RADIUS_SURFACE = {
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

function isRadiusImportInputSettings(value: RadiusImportInputOptions | undefined): value is RadiusImportInputSettings {
  return Boolean(value && ('importOptions' in value || 'safariArchivePath' in value))
}

export function toRadiusBrowserImportSource(browser: ExtractableBrowser): BrowserImportSource {
  return PROFILE_EXTRACTOR_BROWSER_TO_RADIUS_SOURCE[browser]
}

export function toRadiusBrowserImportSurface(surface: ProfileExtractorSurface): BrowserImportSurface | null {
  return PROFILE_EXTRACTOR_SURFACE_TO_RADIUS_SURFACE[surface] ?? null
}

export function formatProfileExtractorWarning(warning: ProfileExtractorWarning): string {
  return warning.code ? `${warning.code}: ${warning.message}` : warning.message
}

function toRadiusSupportedSurfaces(surfaces: readonly ProfileExtractorSurface[]): BrowserImportSurface[] {
  const mappedSurfaces: BrowserImportSurface[] = []
  const seen = new Set<BrowserImportSurface>()

  for (const surface of surfaces) {
    const radiusSurface = toRadiusBrowserImportSurface(surface)
    if (!radiusSurface || seen.has(radiusSurface)) continue
    seen.add(radiusSurface)
    mappedSurfaces.push(radiusSurface)
  }

  return mappedSurfaces
}

function toRadiusAvailability(availability: ExtractedProfileCandidate['availability']): BrowserImportAvailability[] {
  return availability.flatMap((entry) => {
    const surface = toRadiusBrowserImportSurface(entry.surface)
    if (!surface) return []

    return [{
      surface,
      available: entry.available,
      ...(entry.requiresUserConsent ? { requiresUserConsent: true } : {}),
      ...(entry.warning ? { warning: entry.warning } : {}),
    }]
  })
}

export function toRadiusImportedTabsSnapshot(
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
    ...(snapshot.warnings?.length ? { warnings: [...snapshot.warnings] } : {}),
    ...(snapshot.sourceIsAuthoritative ? { sourceIsAuthoritative: true } : {}),
    tabs: snapshot.tabs.map((tab) => {
      const favicon = faviconForImportedTab(tab, faviconLookup)
      return {
        ...tab,
        url: tab.url,
        ...(tab.title ? { title: tab.title } : {}),
        ...(tab.sourceId ? { sourceId: tab.sourceId } : {}),
        ...(tab.groupId ? { groupId: tab.groupId } : {}),
        ...(tab.pinned ? { pinned: true } : {}),
        ...(tab.windowId ? { windowId: tab.windowId } : {}),
        ...(typeof tab.active === 'boolean' ? { active: tab.active } : {}),
        ...(tab.customTitle ? { customTitle: tab.customTitle } : {}),
        ...(tab.sourceRole ? { sourceRole: tab.sourceRole } : {}),
        ...(tab.navigationHistory ? { navigationHistory: structuredClone(tab.navigationHistory) } : {}),
        ...(tab.metadata ? { metadata: structuredClone(tab.metadata) } : {}),
        ...(favicon ? { favicons: [favicon] } : {}),
      }
    }),
    groups: snapshot.groups.map((group) => ({
      ...group,
      id: group.id,
      name: group.name,
      collapsed: group.collapsed,
      createdAt: group.createdAt,
      ...(group.pinned ? { pinned: true } : {}),
      tabIndexes: [...group.tabIndexes],
      ...(group.color ? { color: group.color } : {}),
      ...(group.metadata ? { metadata: structuredClone(group.metadata) } : {}),
    })),
    ...(splits && splits.length > 0 ? { splits } : {}),
    activeTabIndex: snapshot.activeTabIndex,
  }
}

export function toRadiusDiscoveredBrowserImportProfile(
  profile: ExtractedProfileCandidate,
): DiscoveredBrowserImportProfile {
  const pendingImportedTabsSnapshot = toRadiusImportedTabsSnapshot(profile.pendingTabsSnapshot, {
    browser: profile.browser,
    profilePath: profile.profilePath,
    userDataPath: profile.userDataPath,
  })

  return {
    id: profile.id,
    browser: toRadiusBrowserImportSource(profile.browser),
    browserName: profile.browserName,
    profileName: profile.profileName,
    ...(profile.profileDetail ? { profileDetail: profile.profileDetail } : {}),
    profilePath: profile.profilePath,
    ...(profile.userDataPath ? { userDataPath: profile.userDataPath } : {}),
    ...(profile.workspaceId ? { workspaceId: profile.workspaceId } : {}),
    ...(profile.workspaceName ? { workspaceName: profile.workspaceName } : {}),
    ...(profile.isWorkspaceProfile ? { isWorkspaceProfile: true } : {}),
    ...(pendingImportedTabsSnapshot ? { pendingImportedTabsSnapshot } : {}),
    supportedSurfaces: toRadiusSupportedSurfaces(profile.supportedSurfaces),
    availability: toRadiusAvailability(profile.availability),
    warnings: profile.warnings.map(formatProfileExtractorWarning),
    ...(profile.sourcePresentation ? { sourcePresentation: structuredClone(profile.sourcePresentation) } : {}),
  }
}

export function toRadiusDiscoverBrowserImportsResult(
  discovery: BrowserDiscoveryResult,
): DiscoverBrowserImportsResult {
  return {
    profiles: discovery.profiles.map(toRadiusDiscoveredBrowserImportProfile),
    warnings: discovery.warnings.map(formatProfileExtractorWarning),
  }
}

export function toRadiusImportBrowserProfileInput(
  profile: ExtractedProfileCandidate,
  options?: RadiusImportInputOptions,
): ImportBrowserProfileInput {
  const settings = isRadiusImportInputSettings(options)
    ? options
    : { importOptions: options }
  const sourceBrowser = toRadiusBrowserImportSource(profile.browser)
  const importOptions = settings.importOptions
  const safariArchivePath = settings.safariArchivePath
  const sourceProfilePath = sourceBrowser === 'safari' && safariArchivePath
    ? safariArchivePath
    : profile.profilePath
  const pendingImportedTabsSnapshot = toRadiusImportedTabsSnapshot(profile.pendingTabsSnapshot, {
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
    ...(profile.warnings.length ? { sourceWarnings: profile.warnings.map(formatProfileExtractorWarning) } : {}),
    ...(profile.sourcePresentation ? { sourcePresentation: structuredClone(profile.sourcePresentation) } : {}),
    ...(profile.workspaceId ? { sourceWorkspaceId: profile.workspaceId } : {}),
    ...(profile.workspaceName ? { sourceWorkspaceName: profile.workspaceName } : {}),
    ...(importOptions ? { importOptions } : {}),
    ...(pendingImportedTabsSnapshot ? { pendingImportedTabsSnapshot } : {}),
  }
}
