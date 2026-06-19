import type {
  BrowserDiscoveryResult,
  ExtractedProfileCandidate,
  ProfileExtractorSurface,
  ProfileExtractorWarning,
  SolBrowserImportSurface,
  SolBrowserProfileImportStores,
  SolDiscoverBrowserImportsResult,
  SolDiscoveredBrowserImportProfile,
  SolImportAvailability,
  SolImportBrowserProfileInput,
} from './types.js'

type SolImportInputOptions =
  | SolBrowserProfileImportStores
  | {
      importOptions?: SolBrowserProfileImportStores
      safariArchivePath?: string
    }

type SolImportInputSettings = {
  importOptions?: SolBrowserProfileImportStores
  safariArchivePath?: string
}

const SOL_SURFACE_BY_EXTRACTOR_SURFACE: Partial<Record<ProfileExtractorSurface, SolBrowserImportSurface>> = {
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

function toSolSurface(surface: ProfileExtractorSurface): SolBrowserImportSurface | null {
  return SOL_SURFACE_BY_EXTRACTOR_SURFACE[surface] ?? null
}

function toSolAvailability(profile: ExtractedProfileCandidate): SolImportAvailability[] {
  return profile.availability.flatMap((entry) => {
    const surface = toSolSurface(entry.surface)
    if (!surface) return []
    return [{
      surface,
      available: entry.available,
      ...(entry.requiresUserConsent ? { requiresUserConsent: true } : {}),
      ...(entry.warning ? { warning: entry.warning } : {}),
    }]
  })
}

function toSolSupportedSurfaces(profile: ExtractedProfileCandidate): SolBrowserImportSurface[] {
  return profile.supportedSurfaces.flatMap((surface) => {
    const solSurface = toSolSurface(surface)
    return solSurface ? [solSurface] : []
  })
}

function isSolImportInputSettings(value: SolImportInputOptions | undefined): value is SolImportInputSettings {
  return Boolean(value && ('importOptions' in value || 'safariArchivePath' in value))
}

export function toSolDiscoveredBrowserImportProfile(
  profile: ExtractedProfileCandidate,
): SolDiscoveredBrowserImportProfile {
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
    supportedSurfaces: toSolSupportedSurfaces(profile),
    availability: toSolAvailability(profile),
    warnings: profile.warnings.map(warningText),
  }
}

export function toSolDiscoverBrowserImportsResult(
  discovery: BrowserDiscoveryResult,
): SolDiscoverBrowserImportsResult {
  return {
    profiles: discovery.profiles.map(toSolDiscoveredBrowserImportProfile),
    warnings: discovery.warnings.map(warningText),
  }
}

export function toSolImportBrowserProfileInput(
  profile: ExtractedProfileCandidate,
  options?: SolImportInputOptions,
): SolImportBrowserProfileInput {
  const settings = isSolImportInputSettings(options)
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
