import type {
  BrowserDiscoveryResult,
  ExtractedProfileCandidate,
  ProfileExtractorSurface,
  ProfileExtractorWarning,
  RadiusBrowserImportSurface,
  RadiusBrowserProfileImportStores,
  RadiusDiscoverBrowserImportsResult,
  RadiusDiscoveredBrowserImportProfile,
  RadiusImportAvailability,
  RadiusImportBrowserProfileInput,
} from './types.js'

type RadiusImportInputOptions =
  | RadiusBrowserProfileImportStores
  | {
      importOptions?: RadiusBrowserProfileImportStores
      safariArchivePath?: string
    }

type RadiusImportInputSettings = {
  importOptions?: RadiusBrowserProfileImportStores
  safariArchivePath?: string
}

const RADIUS_SURFACE_BY_EXTRACTOR_SURFACE: Partial<Record<ProfileExtractorSurface, RadiusBrowserImportSurface>> = {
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
}

function warningText(warning: ProfileExtractorWarning): string {
  return warning.code ? `${warning.code}: ${warning.message}` : warning.message
}

function toRadiusSurface(surface: ProfileExtractorSurface): RadiusBrowserImportSurface | null {
  return RADIUS_SURFACE_BY_EXTRACTOR_SURFACE[surface] ?? null
}

function toRadiusAvailability(profile: ExtractedProfileCandidate): RadiusImportAvailability[] {
  return profile.availability.flatMap((entry) => {
    const surface = toRadiusSurface(entry.surface)
    if (!surface) return []
    return [{
      surface,
      available: entry.available,
      ...(entry.requiresUserConsent ? { requiresUserConsent: true } : {}),
      ...(entry.warning ? { warning: entry.warning } : {}),
    }]
  })
}

function toRadiusSupportedSurfaces(profile: ExtractedProfileCandidate): RadiusBrowserImportSurface[] {
  return profile.supportedSurfaces.flatMap((surface) => {
    const radiusSurface = toRadiusSurface(surface)
    return radiusSurface ? [radiusSurface] : []
  })
}

function isRadiusImportInputSettings(value: RadiusImportInputOptions | undefined): value is RadiusImportInputSettings {
  return Boolean(value && ('importOptions' in value || 'safariArchivePath' in value))
}

export function toRadiusDiscoveredBrowserImportProfile(
  profile: ExtractedProfileCandidate,
): RadiusDiscoveredBrowserImportProfile {
  const pendingImportedTabsSnapshot = profile.pendingTabsSnapshot
  return {
    id: profile.id,
    browser: profile.browser,
    browserName: profile.browserName,
    profileName: profile.profileName,
    ...(profile.profileDetail ? { profileDetail: profile.profileDetail } : {}),
    profilePath: profile.profilePath,
    ...(profile.userDataPath ? { userDataPath: profile.userDataPath } : {}),
    ...(profile.workspaceId ? { workspaceId: profile.workspaceId } : {}),
    ...(profile.workspaceName ? { workspaceName: profile.workspaceName } : {}),
    ...(profile.isWorkspaceProfile ? { isWorkspaceProfile: true } : {}),
    ...(pendingImportedTabsSnapshot ? { pendingImportedTabsSnapshot } : {}),
    supportedSurfaces: toRadiusSupportedSurfaces(profile),
    availability: toRadiusAvailability(profile),
    warnings: profile.warnings.map(warningText),
  }
}

export function toRadiusDiscoverBrowserImportsResult(
  discovery: BrowserDiscoveryResult,
): RadiusDiscoverBrowserImportsResult {
  return {
    profiles: discovery.profiles.map(toRadiusDiscoveredBrowserImportProfile),
    warnings: discovery.warnings.map(warningText),
  }
}

export function toRadiusImportBrowserProfileInput(
  profile: ExtractedProfileCandidate,
  options?: RadiusImportInputOptions,
): RadiusImportBrowserProfileInput {
  const settings = isRadiusImportInputSettings(options)
    ? options
    : { importOptions: options }
  const importOptions = settings.importOptions
  const safariArchivePath = settings.safariArchivePath
  const sourceProfilePath = profile.browser === 'safari' && safariArchivePath
    ? safariArchivePath
    : profile.profilePath

  return {
    sourceBrowser: profile.browser,
    sourceProfilePath,
    ...(profile.userDataPath
      ? { sourceUserDataPath: profile.userDataPath }
      : profile.browser === 'safari' && safariArchivePath
        ? { sourceUserDataPath: profile.profilePath }
        : {}),
    sourceProfileName: profile.profileName,
    ...(profile.workspaceId ? { sourceWorkspaceId: profile.workspaceId } : {}),
    ...(profile.workspaceName ? { sourceWorkspaceName: profile.workspaceName } : {}),
    ...(importOptions ? { importOptions } : {}),
    ...(profile.pendingTabsSnapshot ? { pendingImportedTabsSnapshot: profile.pendingTabsSnapshot } : {}),
  }
}
