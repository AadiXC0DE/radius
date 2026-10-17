import { readFileSync } from 'node:fs'
import { basename, join } from 'node:path'

import { app, dialog } from 'electron'

import type {
  BrowserImportRunResult,
  BrowserImportSource,
  BrowserImportSurface,
  BrowserShellProfileRecord,
  DiscoveredBrowserImportProfile,
  DiscoverBrowserImportsResult,
} from '@shared/profiles/contracts'
import {
  type BrowserImportDialogCard,
  type BrowserImportDialogItem,
  type BrowserImportDialogPresentationMode,
  type MacNativeSettingsBridge,
  createMacNativeSettingsBridge,
} from '@main/features/settings/native-settings-bridge'

import { refreshDiaPinnedTabsForSelectedProfiles } from './browser-import-discovery'
import {
  discoverBrowserImportsInBackground,
  discoverBrowserImportsWithGrantedAccess,
} from './browser-import-discovery-background.ts'
import { runBrowserImport } from './browser-import-orchestrator'
import { prepareBrowserSecretImportAccess } from './browser-secret-import'
import {
  arcSidebarCacheKeyForItemId,
  faviconForUrl,
  loadArcSidebarFaviconCache,
  loadFaviconMaps,
  type SourceFaviconMaps,
} from './lib/source-favicon-maps.ts'
import { getProfileRegistry } from '@main/features/profiles/registry/profile-registry'
import { getProfileWindowManager } from '@main/features/profiles/window-manager/profile-window-manager'
import { captureBrowserImportFlowEvent } from '@main/lib/observability/browser-import-sentry-adapter'

const BROWSER_CARD_COLORS: Record<BrowserImportSource, number> = {
  arc: 0x5646E8,
  dia: 0x1F8A70,
  chrome: 0x4285F4,
  brave: 0xFB542B,
  safari: 0x0A84FF,
  firefox: 0xFF7139,
}

const BROWSER_LOGO_ASSETS: Partial<
  Record<BrowserImportSource, { path: string; iconSize: number }>
> = {
  safari: { path: 'settings/browser-import/safari-logo.png', iconSize: 44 },
  arc: { path: 'settings/browser-import/arc-logo.png', iconSize: 44 },
  dia: { path: 'settings/browser-import/dia-logo.png', iconSize: 44 },
  chrome: { path: 'settings/browser-import/chrome-logo.png', iconSize: 44 },
  brave: { path: 'settings/browser-import/brave-logo.png', iconSize: 44 },
  firefox: { path: 'settings/browser-import/firefox-logo.png', iconSize: 44 },
}

const IMPORT_PROGRESS_PAINT_DELAY_MS = 50

export type BrowserImportWizardOptions = {
  presentationMode?: BrowserImportDialogPresentationMode
  discovered?: DiscoverBrowserImportsResult
  /** Dev menu override: show the access step once per wizard, even with a saved grant. */
  forceChromeAccess?: boolean
}

type ImportItemDef = {
  surface?: BrowserImportSurface
  id: string
  label: string
  symbolName: string
  requiresPasswordImport?: boolean
}

const IMPORT_ITEM_DEFS: ImportItemDef[] = [
  { surface: 'bookmarks', id: 'bookmarks', label: 'Bookmarks', symbolName: 'bookmark' },
  { surface: 'extensions', id: 'extensions', label: 'Extensions', symbolName: 'puzzlepiece.extension' },
  { surface: 'tabs', id: 'tabs', label: 'Tabs', symbolName: 'rectangle.stack' },
  { surface: 'tabGroups', id: 'tabGroups', label: 'Groups', symbolName: 'square.grid.2x2' },
  { surface: 'downloadHistory', id: 'downloads', label: 'Downloads', symbolName: 'arrow.down.to.line' },
  {
    surface: 'cookies',
    id: 'cookies',
    label: 'Cookies',
    symbolName: 'circle.grid.2x2',
    requiresPasswordImport: true,
  },
  {
    surface: 'passwords',
    id: 'passwords',
    label: 'Passwords',
    symbolName: 'key',
    requiresPasswordImport: true,
  },
  {
    surface: 'creditCards',
    id: 'creditCards',
    label: 'Credit Cards',
    symbolName: 'creditcard',
    requiresPasswordImport: true,
  },
]

const ARC_IMPORT_ITEM_DEFS: ImportItemDef[] = [
  { surface: 'bookmarks', id: 'arc-favorites', label: 'Favorites', symbolName: 'star' },
  { surface: 'extensions', id: 'arc-extensions', label: 'Extensions', symbolName: 'puzzlepiece.extension' },
  { surface: 'tabs', id: 'arc-pinned-tabs', label: 'Pinned Tabs', symbolName: 'pin' },
  { surface: 'downloadHistory', id: 'downloads', label: 'Downloads', symbolName: 'arrow.down.to.line' },
  {
    surface: 'creditCards',
    id: 'arc-creditCards',
    label: 'Credit Cards',
    symbolName: 'creditcard',
    requiresPasswordImport: true,
  },
  { id: 'arc-spaces', label: 'Spaces', symbolName: 'rectangle.stack' },
]

const SAFARI_IMPORT_ITEM_DEFS: ImportItemDef[] = [
  { id: 'safari-passwords', label: 'Passwords', symbolName: 'key' },
  { id: 'safari-bookmarks', label: 'Bookmarks', symbolName: 'bookmark' },
]

function isChromiumImportSource(
  browser: BrowserImportSource,
): browser is Extract<BrowserImportSource, 'arc' | 'dia' | 'chrome' | 'brave'> {
  return browser === 'arc' || browser === 'dia' || browser === 'chrome' || browser === 'brave'
}

function titleForPreviewUrl(url: string): string {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '')
    const firstSegment = host.split('.')[0] || host
    if (!firstSegment) return 'Site'
    const labels: Record<string, string> = {
      calendar: 'Calendar',
      mail: 'Gmail',
      twitter: 'X',
      youtube: 'YouTube',
    }
    return labels[firstSegment] ?? `${firstSegment.charAt(0).toUpperCase()}${firstSegment.slice(1)}`
  } catch {
    return 'Site'
  }
}

function domainForPreviewUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

function arcPreviewItemsForProfile(
  profile: DiscoveredBrowserImportProfile,
  faviconCache: Map<string, SourceFaviconMaps>,
  arcSidebarFaviconCache: Map<string, Map<string, string>>,
) {
  const tabs = profile.pendingImportedTabsSnapshot?.tabs ?? []
  const maps = faviconCache.get(profile.profilePath) ?? loadFaviconMaps(profile.profilePath)
  faviconCache.set(profile.profilePath, maps)
  const arcIconCacheKey = profile.userDataPath ?? profile.profilePath
  const arcIconCache = arcSidebarFaviconCache.get(arcIconCacheKey)
    ?? loadArcSidebarFaviconCache(profile.userDataPath)
  arcSidebarFaviconCache.set(arcIconCacheKey, arcIconCache)

  const seen = new Set<string>()
  return tabs
    .filter((tab) => {
      if (!tab.url || seen.has(tab.url)) return false
      seen.add(tab.url)
      return true
    })
    .slice(0, 16)
    .map((tab) => {
      const faviconDataUrl = tab.sourceId
        ? arcIconCache.get(arcSidebarCacheKeyForItemId(tab.sourceId)) ?? faviconForUrl(maps, tab.url)
        : faviconForUrl(maps, tab.url)
      return {
        url: tab.url,
        title: tab.title ?? titleForPreviewUrl(tab.url),
        domain: domainForPreviewUrl(tab.url),
        pinned: tab.pinned === true,
        ...(faviconDataUrl ? { faviconDataUrl } : {}),
      }
    })
}

function browserDisplayName(browser: BrowserImportSource, fallback: string): string {
  return browser === 'chrome' ? 'Chrome' : fallback
}

function targetImportProfileName(profile: DiscoveredBrowserImportProfile): string {
  const name = profile.workspaceName ?? profile.profileName
  const trimmed = name.trim()
  return trimmed || 'Imported Profile'
}

function normalizedProfileName(name: string): string {
  return name.trim().toLocaleLowerCase()
}

function readChromiumLastUsedProfileDirectoryName(userDataPath?: string): string | null {
  if (!userDataPath) return null
  try {
    const parsed = JSON.parse(readFileSync(join(userDataPath, 'Local State'), 'utf8')) as {
      profile?: { last_used?: string }
    } | null
    const lastUsed = parsed?.profile?.last_used?.trim()
    return lastUsed || null
  } catch {
    return null
  }
}

function preferredChromeImportProfile(
  profiles: readonly DiscoveredBrowserImportProfile[],
): DiscoveredBrowserImportProfile | null {
  return profiles.find((profile) => {
    if (profile.browser !== 'chrome') return false
    const lastUsed = readChromiumLastUsedProfileDirectoryName(profile.userDataPath)
    return Boolean(lastUsed && basename(profile.profilePath) === lastUsed)
  }) ?? null
}

function sourcePathForImportInput(
  profile: DiscoveredBrowserImportProfile,
  safariArchivePath?: string,
): string {
  return profile.browser === 'safari'
    ? safariArchivePath || profile.profilePath
    : profile.profilePath
}

function importedProfileForSource(
  result: BrowserImportRunResult,
  sourceProfile: DiscoveredBrowserImportProfile | null,
  safariArchivePath?: string,
): BrowserShellProfileRecord | null {
  if (!sourceProfile) return null
  const sourceProfilePath = sourcePathForImportInput(sourceProfile, safariArchivePath)
  return result.profiles.find((entry) =>
    entry.sourceBrowser === sourceProfile.browser &&
    entry.sourceProfilePath === sourceProfilePath
  )?.profile ?? null
}

async function showBrowserImportFailureIfNeeded(result: BrowserImportRunResult): Promise<void> {
  const failedCount = result.profiles.filter((entry) => entry.profile === null).length
  if (failedCount === 0) return

  const succeededCount = result.profiles.length - failedCount
  const allFailed = succeededCount === 0
  await dialog.showMessageBox({
    type: allFailed ? 'error' : 'warning',
    message: allFailed ? 'Browser import failed' : 'Some browser profiles could not be imported',
    detail: allFailed
      ? 'Radius could not import the selected browser data. Verify the selected browser profile or Safari export and try again.'
      : `${failedCount} of ${result.profiles.length} selected browser profiles could not be imported. The remaining profiles were imported successfully.`,
  })
}

function prioritizeImportedProfiles(
  profiles: readonly BrowserShellProfileRecord[],
  preferredProfile: BrowserShellProfileRecord | null,
): BrowserShellProfileRecord[] {
  if (!preferredProfile) return [...profiles]
  return [
    preferredProfile,
    ...profiles.filter((profile) => profile.id !== preferredProfile.id),
  ]
}

function existingProfilesMatchingImportNames(
  profiles: readonly DiscoveredBrowserImportProfile[],
): BrowserShellProfileRecord[] {
  const importNames = new Set(profiles.map((profile) => normalizedProfileName(targetImportProfileName(profile))))
  return getProfileRegistry()
    .listProfiles()
    .filter((profile) => importNames.has(normalizedProfileName(profile.name)))
}

async function confirmOverwriteExistingProfiles(
  bridge: MacNativeSettingsBridge,
  duplicates: readonly BrowserShellProfileRecord[],
): Promise<boolean> {
  if (duplicates.length === 0) return true

  const names = [...new Set(duplicates.map((profile) => profile.name.trim()).filter(Boolean))]
  return bridge.showBrowserImportOverwriteConfirmation({
    profileNames: names,
    targetAppName: 'Radius',
  })
}

function removeOverwrittenProfiles(
  duplicates: readonly BrowserShellProfileRecord[],
  importedProfiles: readonly BrowserShellProfileRecord[],
): void {
  if (duplicates.length === 0 || importedProfiles.length === 0) return

  const registry = getProfileRegistry()
  const profileWindowManager = getProfileWindowManager()
  const importedNames = new Set(importedProfiles.map((profile) => normalizedProfileName(profile.name)))
  const importedIds = new Set(importedProfiles.map((profile) => profile.id))

  for (const duplicate of duplicates) {
    if (importedIds.has(duplicate.id) || !importedNames.has(normalizedProfileName(duplicate.name))) {
      continue
    }

    for (const window of profileWindowManager.getWindowsForProfile(duplicate.id)) {
      window.close()
    }
    registry.removeProfile(duplicate.id)
  }
}

function profileDialogLabel(profile: DiscoveredBrowserImportProfile): { name: string; detail?: string } {
  if (profile.workspaceName) {
    return {
      name: profile.workspaceName,
      detail: profile.profileDetail ?? profile.profileName,
    }
  }
  return {
    name: profile.profileName,
    ...(profile.profileDetail ? { detail: profile.profileDetail } : {}),
  }
}

function resolveBrowserShellAssetPath(relativePath: string): string {
  const packagedResourcesPath = (process as typeof process & { resourcesPath?: string }).resourcesPath
  const assetsRoot = app.isPackaged
    ? join(packagedResourcesPath ?? app.getAppPath(), 'assets')
    : join(app.getAppPath(), 'assets')

  return join(assetsRoot, relativePath)
}

function importItemsForProfiles(
  browser: BrowserImportSource,
  profiles: readonly DiscoveredBrowserImportProfile[],
): BrowserImportDialogItem[] {
  const surfaces = new Set<BrowserImportSurface>()
  for (const profile of profiles) {
    for (const surface of profile.supportedSurfaces) {
      surfaces.add(surface)
    }
  }
  const hasArcSpaces = browser === 'arc' && profiles.some((profile) => profile.isWorkspaceProfile)
  if (browser === 'safari') {
    return SAFARI_IMPORT_ITEM_DEFS.map(({ id, label, symbolName, requiresPasswordImport }) => ({
      id,
      label,
      symbolName,
      ...(requiresPasswordImport ? { requiresPasswordImport } : {}),
    }))
  }
  const defs = browser === 'arc' ? ARC_IMPORT_ITEM_DEFS : IMPORT_ITEM_DEFS

  return defs
    .filter((item) => {
      if (browser === 'firefox' && item.surface === 'passwords') return false
      return item.surface ? surfaces.has(item.surface) : hasArcSpaces
    })
    .map(({ id, label, symbolName, requiresPasswordImport }) => ({
      id,
      label,
      symbolName,
      ...(requiresPasswordImport ? { requiresPasswordImport } : {}),
    }))
}

function progressItemsForProfiles(options: {
  browser: BrowserImportSource
  profiles: readonly DiscoveredBrowserImportProfile[]
  importCookies: boolean
  importPasswords: boolean
  importCreditCards: boolean
}): BrowserImportDialogItem[] {
  return importItemsForProfiles(options.browser, options.profiles).filter((item) => {
    if (item.id === 'cookies') return options.importCookies
    if (item.id === 'passwords') return options.importPasswords
    if (item.id === 'creditCards' || item.id === 'arc-creditCards') return options.importCreditCards
    if (item.id === 'safari-passwords') return options.importPasswords
    return true
  })
}

function waitForImportProgressPaint(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, IMPORT_PROGRESS_PAINT_DELAY_MS)
  })
}

function buildBrowserCards(
  profiles: readonly DiscoveredBrowserImportProfile[],
  chromeAccessRequired: boolean,
): BrowserImportDialogCard[] {
  const byBrowser = new Map<BrowserImportSource, DiscoveredBrowserImportProfile[]>()
  const faviconCache = new Map<string, SourceFaviconMaps>()
  const arcSidebarFaviconCache = new Map<string, Map<string, string>>()
  for (const profile of profiles) {
    byBrowser.set(profile.browser, [...(byBrowser.get(profile.browser) ?? []), profile])
  }

  const cards: BrowserImportDialogCard[] = []
  for (const [browser, browserProfiles] of byBrowser) {
    const firstProfile = browserProfiles[0]
    if (!firstProfile) continue
    const logoAsset = BROWSER_LOGO_ASSETS[browser]
    const profileNames: string[] = []
    const dialogProfiles = browserProfiles.map((profile) => {
      const label = profile.workspaceName
        ? `${profile.profileName} / ${profile.workspaceName}`
        : profile.profileName
      if (!profileNames.includes(label)) {
        profileNames.push(label)
      }
      const profileLabel = profileDialogLabel(profile)
      return {
        id: profile.id,
        name: profileLabel.name,
        ...(profileLabel.detail ? { detail: profileLabel.detail } : {}),
        ...(browser === 'arc'
          ? {
              previewItems: arcPreviewItemsForProfile(profile, faviconCache, arcSidebarFaviconCache),
              folderNames: profile.pendingImportedTabsSnapshot?.groups.map((group) => group.name).slice(0, 3) ?? [],
            }
          : {}),
      }
    })
    cards.push({
      browser,
      browserName: browserDisplayName(browser, firstProfile.browserName),
      profileCount: browserProfiles.length,
      profileNames,
      profiles: dialogProfiles,
      importItems: importItemsForProfiles(browser, browserProfiles),
      colorHex: BROWSER_CARD_COLORS[browser],
      ...(logoAsset
        ? {
            iconImagePath: resolveBrowserShellAssetPath(logoAsset.path),
            iconSize: logoAsset.iconSize,
          }
        : {}),
    })
  }
  // Discovery cannot enumerate protected profiles, but Chrome must remain selectable
  // so the user can reach the conditional access step.
  if (chromeAccessRequired && !byBrowser.has('chrome')) {
    const logoAsset = BROWSER_LOGO_ASSETS.chrome
    cards.unshift({
      browser: 'chrome',
      browserName: 'Google Chrome',
      profileCount: 0,
      profileNames: [],
      profiles: [],
      importItems: [],
      colorHex: BROWSER_CARD_COLORS.chrome,
      ...(logoAsset ? { iconImagePath: resolveBrowserShellAssetPath(logoAsset.path), iconSize: logoAsset.iconSize } : {}),
    })
  }
  return cards
}

export async function runChromeBrowserImportWizard(
  options: BrowserImportWizardOptions = {},
): Promise<BrowserShellProfileRecord[]> {
  return runBrowserImportWizard(options)
}

export async function runBrowserImportWizard(
  options: BrowserImportWizardOptions = {},
): Promise<BrowserShellProfileRecord[]> {
  const startedAt = Date.now()
  const presentationMode = options.presentationMode ?? 'standalone'
  captureBrowserImportFlowEvent('wizard', 'started', { presentationMode })
  try {
    return await runBrowserImportWizardFlow(options)
  } catch (error) {
    captureBrowserImportFlowEvent('wizard', 'failed', { presentationMode, elapsedMs: Date.now() - startedAt }, error)
    throw error
  }
}

async function runBrowserImportWizardFlow(
  options: BrowserImportWizardOptions,
): Promise<BrowserShellProfileRecord[]> {
  let discovered = options.discovered ?? await discoverBrowserImportsInBackground()
  const bridge = createMacNativeSettingsBridge()
  if (!bridge.isAvailable()) {
    throw new Error('The macOS native browser import dialog is unavailable.')
  }

  const presentationMode = options.presentationMode ?? 'standalone'
  let forceChromeAccess = !app.isPackaged && options.forceChromeAccess === true
  const chromeAccessWarning = () => forceChromeAccess || discovered.warnings.some((entry) =>
    entry.startsWith('macos_chrome_data_access_required:'),
  )
  let chromeAccessActive = false
  if (!forceChromeAccess && chromeAccessWarning()) {
    chromeAccessActive = bridge.restoreChromeImportAccess()
    captureBrowserImportFlowEvent('chrome-access', chromeAccessActive ? 'restored' : 'restore-unavailable', { presentationMode })
    if (chromeAccessActive) discovered = await discoverBrowserImportsWithGrantedAccess()
  }
  let accessAttempt = 0
  let resumeChromeImport = false
  let result: ReturnType<MacNativeSettingsBridge['showBrowserImportDialog']>
  for (;;) {
    if (discovered.profiles.length === 0 && discovered.warnings.length === 0 && !chromeAccessWarning()) {
      captureBrowserImportFlowEvent('wizard', 'empty', { presentationMode })
      await dialog.showMessageBox({
        type: 'info',
        message: 'No browser profiles found',
        detail: 'Radius did not find any local Chrome, Safari, Arc, Dia, Firefox, or Brave profiles available to import on this Mac.',
      })
      return []
    }

    const browserCards = buildBrowserCards(discovered.profiles, chromeAccessWarning())
    const forcedAccess = forceChromeAccess
    result = bridge.showBrowserImportDialog({
      profileCount: discovered.profiles.length,
      browserCount: browserCards.length,
      browserCards,
      warnings: discovered.warnings.filter((entry) =>
        !entry.startsWith('macos_chrome_data_access_required:'),
      ),
      chromeAccessRequired: chromeAccessWarning(),
      resumeChromeImport,
      passwordPromptCount: discovered.profiles.length,
      passwordPromptImagePath: resolveBrowserShellAssetPath(
        'settings/browser-import/password-import-allow.png',
      ),
      safariExportImagePath: resolveBrowserShellAssetPath(
        'settings/browser-import/safari-export-menu.png',
      ),
      targetAppName: 'Radius',
      presentationMode,
    }, (outcome, elapsedMs) => {
      if (outcome === 'requested') accessAttempt++
      captureBrowserImportFlowEvent('chrome-access', outcome, {
        presentationMode, elapsedMs, attempt: accessAttempt, forcedAccess,
      })
    })
    if (result.chromeAccessGranted) {
      // The override applies to the next wizard again, not to this grant's retry loop.
      forceChromeAccess = false
      if (!result.confirmed) {
        captureBrowserImportFlowEvent('wizard', 'cancelled', { presentationMode })
        return []
      }
      // A thread shares the native sheet's process-wide security scope while
      // keeping the filesystem sweep off the AppKit/main event loop. Consent
      // has already finished; show the normal loading screen before the scan.
      chromeAccessActive = true
      if (!bridge.showBrowserImportProgress({ includeSecrets: result.importPasswords })) {
        bridge.closeBrowserImportDialog()
        throw new Error('The browser import progress view is unavailable.')
      }
      await waitForImportProgressPaint()
      try {
        discovered = await discoverBrowserImportsWithGrantedAccess()
      } catch (error) {
        bridge.closeBrowserImportDialog()
        throw error
      }
      resumeChromeImport = true
      if (chromeAccessWarning()) {
        captureBrowserImportFlowEvent('chrome-access', 'still-unreadable', { presentationMode, attempt: accessAttempt })
        continue
      }
      const chromeProfiles = discovered.profiles.filter((profile) => profile.browser === 'chrome')
      if (chromeProfiles.length === 0) {
        captureBrowserImportFlowEvent('chrome-access', 'empty', { presentationMode, attempt: accessAttempt })
        discovered = {
          ...discovered,
          warnings: [...discovered.warnings, 'Chrome is accessible, but no profiles were found. Open Chrome to create a profile, then try again.'],
        }
        continue
      }
      // Profiles could not be selected before permission. Match the previous
      // post-grant default of selecting all discovered Chrome profiles.
      result = { ...result, selectedProfileIds: chromeProfiles.map((profile) => profile.id) }
      break
    }
    resumeChromeImport = false
    if (!result.rediscover) break
    captureBrowserImportFlowEvent('wizard', 'retry', { presentationMode })
    discovered = await (chromeAccessActive
      ? discoverBrowserImportsWithGrantedAccess()
      : discoverBrowserImportsInBackground())
  }

  if (!result.confirmed) {
    captureBrowserImportFlowEvent('wizard', 'cancelled', { presentationMode })
    return []
  }

  const selectedBrowsers = new Set(result.selectedBrowsers ?? [])
  const selectedProfileIds = new Set(result.selectedProfileIds ?? [])
  const hasProfileSelection = Array.isArray(result.selectedProfileIds)
  let selectedProfiles = discovered.profiles.filter((profile) =>
    selectedBrowsers.has(profile.browser) &&
    (!hasProfileSelection || selectedProfileIds.has(profile.id)),
  )
  if (selectedProfiles.length === 0) {
    captureBrowserImportFlowEvent('wizard', 'skipped', { presentationMode })
    bridge.closeBrowserImportDialog()
    return []
  }
  const diaTabsRefresh = await refreshDiaPinnedTabsForSelectedProfiles(selectedProfiles)
  selectedProfiles = diaTabsRefresh.profiles
  if (diaTabsRefresh.warnings.length > 0) {
    await dialog.showMessageBox({
      type: 'warning',
      message: 'Some Dia tabs could not be read',
      detail: diaTabsRefresh.warnings.slice(0, 4).join('\n'),
    })
  }
  const preferredSelectedProfile = preferredChromeImportProfile(selectedProfiles) ?? selectedProfiles[0] ?? null

  const duplicateProfiles = existingProfilesMatchingImportNames(selectedProfiles)
  const shouldOverwriteDuplicates = duplicateProfiles.length > 0
    ? await confirmOverwriteExistingProfiles(bridge, duplicateProfiles)
    : false

  const requestedSecretImport = result.importPasswords === true

  const profileSupportsSurface = (
    profile: DiscoveredBrowserImportProfile,
    surface: BrowserImportSurface,
  ) => profile.supportedSurfaces.includes(surface)

  const canImportCookies = (profile: DiscoveredBrowserImportProfile) => {
    if (!requestedSecretImport || profile.browser === 'safari') return false
    if (isChromiumImportSource(profile.browser)) return profileSupportsSurface(profile, 'cookies')
    return profile.browser === 'firefox' && profileSupportsSurface(profile, 'cookies')
  }
  const canImportPasswords = (profile: DiscoveredBrowserImportProfile) =>
    profile.browser === 'safari'
      ? Boolean(result.safariArchivePath)
      : requestedSecretImport &&
        isChromiumImportSource(profile.browser) &&
        profileSupportsSurface(profile, 'passwords')
  const canImportCreditCards = (profile: DiscoveredBrowserImportProfile) =>
    requestedSecretImport &&
    isChromiumImportSource(profile.browser) &&
    profileSupportsSurface(profile, 'creditCards')

  const selectedBrowser = selectedProfiles[0]?.browser
  if (selectedBrowser) {
    const progressItems = progressItemsForProfiles({
      browser: selectedBrowser,
      profiles: selectedProfiles,
      importCookies: selectedProfiles.some((profile) => canImportCookies(profile)),
      importPasswords: selectedProfiles.some((profile) => canImportPasswords(profile)),
      importCreditCards: selectedProfiles.some((profile) => canImportCreditCards(profile)),
    })
    const progressShown = bridge.showBrowserImportProgress({
      includeSecrets: progressItems.some((item) => item.requiresPasswordImport === true),
      importItemIds: progressItems.map((item) => item.id),
      importItems: progressItems,
    })
    if (!progressShown) {
      bridge.closeBrowserImportDialog()
      throw new Error('The browser import progress view is unavailable.')
    }
    await waitForImportProgressPaint()
  }

  let secretImportAvailableSources: Set<BrowserImportSource> | null = null
  const canUsePreparedSecretImport = (profile: DiscoveredBrowserImportProfile) =>
    !secretImportAvailableSources || secretImportAvailableSources.has(profile.browser)

  const importOptionsForProfile = (profile: DiscoveredBrowserImportProfile) => {
    if (profile.browser === 'safari') {
      return {
        tabs: false,
        tabGroups: false,
        bookmarks: true,
        history: true,
        passwords: Boolean(result.safariArchivePath),
        cookies: false,
        creditCards: false,
        autofill: false,
        preferences: false,
        siteStorage: false,
        favicons: false,
        downloadHistory: false,
      }
    }

    return {
      cookies: canImportCookies(profile) && canUsePreparedSecretImport(profile),
      passwords: canImportPasswords(profile) && canUsePreparedSecretImport(profile),
      creditCards: canImportCreditCards(profile) && canUsePreparedSecretImport(profile),
      siteStorage: false,
      downloadHistory: isChromiumImportSource(profile.browser) &&
        profileSupportsSurface(profile, 'downloadHistory'),
      extensions: isChromiumImportSource(profile.browser) &&
        profileSupportsSurface(profile, 'extensions'),
    }
  }

  const requestedSecretProfiles = selectedProfiles.filter((profile) =>
    canImportCookies(profile) || canImportPasswords(profile) || canImportCreditCards(profile),
  )
  if (requestedSecretProfiles.length > 0) {
    const secretAccess = await prepareBrowserSecretImportAccess(
      requestedSecretProfiles.map((profile) => ({
        sourceBrowser: profile.browser,
        importOptions: {
          cookies: canImportCookies(profile),
          passwords: canImportPasswords(profile),
          creditCards: canImportCreditCards(profile),
        },
      })),
    )
    const secretAccessWarnings = [...secretAccess.warnings]
    if (secretAccessWarnings.length > 0) {
      await dialog.showMessageBox({
        type: 'warning',
        message: 'Some passwords and cookies could not be read',
        detail: [
          ...secretAccessWarnings.slice(0, 3),
          'Other selected browser data will still be imported.',
        ].join('\n'),
      })
    }
    secretImportAvailableSources = new Set(secretAccess.availableSources)
    const unavailableSourceCount = new Set(requestedSecretProfiles
      .filter(profile => !secretImportAvailableSources?.has(profile.browser))
      .map(profile => profile.browser)).size
    captureBrowserImportFlowEvent('secret-access', unavailableSourceCount > 0 ? 'unavailable' : 'completed', {
      presentationMode, unavailableSourceCount, warningCount: secretAccessWarnings.length,
    })
  }

  const importInputProfiles = selectedProfiles.map((profile) => ({
    sourceBrowser: profile.browser,
    sourceProfilePath: sourcePathForImportInput(profile, result.safariArchivePath),
    sourceUserDataPath: profile.userDataPath,
    sourceProfileName: profile.sourceProfileName ?? profile.profileName,
    sourceWorkspaceId: profile.workspaceId,
    sourceWorkspaceName: profile.workspaceName,
    pendingImportedTabsSnapshot: profile.pendingImportedTabsSnapshot,
    name: targetImportProfileName(profile),
    importOptions: importOptionsForProfile(profile),
  }))

  let importResult: Awaited<ReturnType<typeof runBrowserImport>>
  try {
    importResult = await runBrowserImport({ profiles: importInputProfiles })
  } finally {
    bridge.closeBrowserImportDialog()
  }

  const importedProfiles = importResult.profiles
    .map((entry) => entry.profile)
    .filter((profile): profile is BrowserShellProfileRecord => profile !== null)
  captureBrowserImportFlowEvent('wizard', importResult.warnings.length > 0 || importedProfiles.length < selectedProfiles.length ? 'partial' : 'completed', {
    presentationMode, profileCount: importedProfiles.length,
    failedProfileCount: selectedProfiles.length - importedProfiles.length,
    warningCount: importResult.warnings.length,
  })
  await showBrowserImportFailureIfNeeded(importResult)
  const preferredImportedProfile = importedProfileForSource(
    importResult,
    preferredSelectedProfile,
    result.safariArchivePath,
  )
  const prioritizedImportedProfiles = prioritizeImportedProfiles(importedProfiles, preferredImportedProfile)
  if (shouldOverwriteDuplicates) {
    removeOverwrittenProfiles(duplicateProfiles, prioritizedImportedProfiles)
  }

  return prioritizedImportedProfiles
}
