import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'

import { app, dialog } from 'electron'

import type {
  BrowserImportRunResult,
  BrowserImportSource,
  BrowserImportSurface,
  BrowserImportWarningDetail,
  BrowserShellProfileRecord,
  DiscoveredBrowserImportProfile,
} from '@shared/profiles/contracts'
import {
  type BrowserImportDialogCard,
  type BrowserImportDialogItem,
  type MacNativeSettingsBridge,
  createMacNativeSettingsBridge,
} from '@main/features/settings/native-settings-bridge'

import {
  discoverBrowserImports,
  refreshDiaPinnedTabsForSelectedProfiles,
} from './browser-import-discovery'
import { runBrowserImport } from './browser-import-orchestrator'
import { prepareBrowserSecretImportAccess } from './browser-secret-import'
import { getProfileRegistry } from '@main/features/profiles/registry/profile-registry'
import { getProfileWindowManager } from '@main/features/profiles/window-manager/profile-window-manager'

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
}

const IMPORT_PROGRESS_PAINT_DELAY_MS = 50
const SQLITE_CLI_CANDIDATES = ['/usr/bin/sqlite3', '/opt/homebrew/bin/sqlite3', 'sqlite3']

type ImportItemDef = {
  surface?: BrowserImportSurface
  id: string
  label: string
  symbolName: string
  requiresPasswordImport?: boolean
}

type FaviconMaps = {
  byUrl: Map<string, string>
  byOrigin: Map<string, string>
  byHost: Map<string, string>
}

const IMPORT_ITEM_DEFS: ImportItemDef[] = [
  { surface: 'bookmarks', id: 'bookmarks', label: 'Bookmarks', symbolName: 'bookmark' },
  { surface: 'history', id: 'history', label: 'History', symbolName: 'book' },
  { surface: 'downloadHistory', id: 'downloads', label: 'Downloads', symbolName: 'arrow.down.circle' },
  { surface: 'tabs', id: 'tabs', label: 'Tabs', symbolName: 'rectangle.stack' },
  { surface: 'tabGroups', id: 'tabGroups', label: 'Groups', symbolName: 'square.grid.2x2' },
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
  { surface: 'history', id: 'arc-history', label: 'History', symbolName: 'book' },
  { surface: 'downloadHistory', id: 'arc-downloads', label: 'Downloads', symbolName: 'arrow.down.circle' },
  { surface: 'bookmarks', id: 'arc-favorites', label: 'Favorites', symbolName: 'star' },
  { surface: 'tabs', id: 'arc-pinned-tabs', label: 'Pinned Tabs', symbolName: 'pin' },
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
  { id: 'safari-history', label: 'History', symbolName: 'book' },
  { id: 'safari-bookmarks', label: 'Bookmarks', symbolName: 'bookmark' },
]

function isChromiumImportSource(
  browser: BrowserImportSource,
): browser is Extract<BrowserImportSource, 'arc' | 'dia' | 'chrome' | 'brave'> {
  return browser === 'arc' || browser === 'dia' || browser === 'chrome' || browser === 'brave'
}

function normalizePreviewUrl(url: string): string | null {
  try {
    const parsed = new URL(url)
    parsed.hash = ''
    return parsed.href
  } catch {
    return null
  }
}

function originForUrl(url: string): string | null {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

function hostForUrl(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return null
  }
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

function copySqliteSnapshot(sourcePath: string): { path: string; cleanup: () => void } {
  const dir = join(tmpdir(), `sol-browser-import-preview-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`)
  mkdirSync(dir, { recursive: true })
  const targetPath = join(dir, basename(sourcePath))
  copyFileSync(sourcePath, targetPath)

  for (const suffix of ['-wal', '-shm']) {
    const sidecar = `${sourcePath}${suffix}`
    if (!existsSync(sidecar)) continue
    try {
      copyFileSync(sidecar, `${targetPath}${suffix}`)
    } catch {
      // Sidecars can rotate while Arc is running; the base snapshot is still useful.
    }
  }

  return {
    path: targetPath,
    cleanup: () => {
      try {
        rmSync(dir, { recursive: true, force: true })
      } catch {
        // Best-effort temp cleanup.
      }
    },
  }
}

function readSqliteRows(dbPath: string, sql: string): Array<Record<string, unknown>> {
  let lastError: unknown = null
  for (const sqlitePath of SQLITE_CLI_CANDIDATES) {
    if (sqlitePath.startsWith('/') && !existsSync(sqlitePath)) continue
    try {
      const output = execFileSync(sqlitePath, ['-readonly', '-json', dbPath, sql], {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
      }).trim()
      return output ? JSON.parse(output) as Array<Record<string, unknown>> : []
    } catch (error) {
      lastError = error
    }
  }
  throw new Error(`Could not read ${basename(dbPath)} with sqlite3: ${lastError instanceof Error ? lastError.message : String(lastError)}`)
}

function readSqliteSnapshotRows(dbPath: string, sql: string): Array<Record<string, unknown>> {
  const snapshot = copySqliteSnapshot(dbPath)
  try {
    return readSqliteRows(snapshot.path, sql)
  } finally {
    snapshot.cleanup()
  }
}

function loadFaviconMaps(profilePath: string): FaviconMaps {
  const dbPath = join(profilePath, 'Favicons')
  const maps: FaviconMaps = { byUrl: new Map(), byOrigin: new Map(), byHost: new Map() }
  if (!existsSync(dbPath)) return maps

  try {
    const rows = readSqliteSnapshotRows(dbPath, `
      SELECT icon_mapping.page_url, hex(favicon_bitmaps.image_data) AS image_data_hex
      FROM icon_mapping
      JOIN favicons ON icon_mapping.icon_id = favicons.id
      JOIN favicon_bitmaps ON favicon_bitmaps.icon_id = favicons.id
      WHERE length(favicon_bitmaps.image_data) > 0
      ORDER BY favicon_bitmaps.width DESC
    `)
    for (const row of rows) {
      const pageUrl = String(row.page_url ?? '')
      const imageHex = String(row.image_data_hex ?? '')
      if (!pageUrl || !imageHex || maps.byUrl.has(pageUrl)) continue
      const dataUrl = `data:image/png;base64,${Buffer.from(imageHex, 'hex').toString('base64')}`
      const normalized = normalizePreviewUrl(pageUrl) ?? pageUrl
      maps.byUrl.set(normalized, dataUrl)
      const origin = originForUrl(pageUrl)
      if (origin && !maps.byOrigin.has(origin)) maps.byOrigin.set(origin, dataUrl)
      const host = hostForUrl(pageUrl)
      if (host && !maps.byHost.has(host)) maps.byHost.set(host, dataUrl)
    }
  } catch {
    return maps
  }

  return maps
}

function loadArcSidebarFaviconCache(userDataPath: string | undefined): Map<string, string> {
  const cache = new Map<string, string>()
  if (!userDataPath) return cache

  const cacheDir = join(dirname(userDataPath), 'SidebarItemsFaviconCache')
  if (!existsSync(cacheDir)) return cache

  let entries: string[] = []
  try {
    entries = readdirSync(cacheDir)
  } catch {
    return cache
  }

  for (const entry of entries) {
    const path = join(cacheDir, entry)
    try {
      cache.set(entry, `data:image/png;base64,${readFileSync(path).toString('base64')}`)
    } catch {
      // Arc can rotate this cache while running; missing one icon is harmless.
    }
  }

  return cache
}

function arcSidebarCacheKeyForItemId(itemId: string): string {
  return createHash('md5').update(itemId).digest('hex')
}

function faviconForUrl(maps: FaviconMaps, url: string): string | undefined {
  const normalized = normalizePreviewUrl(url) ?? url
  return maps.byUrl.get(normalized)
    ?? maps.byOrigin.get(originForUrl(url) ?? '')
    ?? maps.byHost.get(hostForUrl(url) ?? '')
}

function arcPreviewItemsForProfile(
  profile: DiscoveredBrowserImportProfile,
  faviconCache: Map<string, FaviconMaps>,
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
    targetAppName: 'Sol',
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

function browserImportWarningSourceLabel(detail: BrowserImportWarningDetail): string {
  const browser = detail.sourceBrowser
    ? detail.sourceBrowser[0].toUpperCase() + detail.sourceBrowser.slice(1)
    : 'Browser'
  const profileName = detail.sourceWorkspaceName ?? detail.sourceProfileName
  return profileName ? `${browser} / ${profileName}` : browser
}

function browserImportWarningSurfaceLabel(surface: BrowserImportSurface | undefined): string {
  if (surface === 'passwords') return 'passwords'
  if (surface === 'cookies') return 'cookies'
  if (surface === 'creditCards') return 'credit cards'
  return surface ?? 'items'
}

function formatBrowserImportWarningDetail(detail: BrowserImportWarningDetail): string {
  const count = typeof detail.count === 'number' && Number.isFinite(detail.count) && detail.count > 0
    ? `${detail.count} `
    : ''
  return `${browserImportWarningSourceLabel(detail)}: ${count}${browserImportWarningSurfaceLabel(detail.surface)} skipped (${detail.reason})`
}

function browserImportWarningLines(result: BrowserImportRunResult): string[] {
  const structured = (result.warningDetails ?? []).map(formatBrowserImportWarningDetail)
  const seen = new Set(structured)
  const unstructured = result.warnings.filter((warning) => {
    const normalized = warning.trim()
    if (!normalized) return false
    if (seen.has(normalized)) return false
    if (structured.length > 0 && /^\d+\s+(cookies|passwords|credit cards)\s+were skipped\.?$/i.test(normalized)) {
      return false
    }
    return true
  })
  return [...structured, ...unstructured]
}

function browserImportWarningDetail(result: BrowserImportRunResult): string {
  const lines = browserImportWarningLines(result)
  const shown = lines.slice(0, 8)
  const remaining = lines.length - shown.length
  return remaining > 0
    ? [...shown, `+ ${remaining} more warning${remaining === 1 ? '' : 's'}.`].join('\n')
    : shown.join('\n')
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

function buildBrowserCards(profiles: readonly DiscoveredBrowserImportProfile[]): BrowserImportDialogCard[] {
  const byBrowser = new Map<BrowserImportSource, DiscoveredBrowserImportProfile[]>()
  const faviconCache = new Map<string, FaviconMaps>()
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
  return cards
}

export async function runChromeBrowserImportWizard(): Promise<BrowserShellProfileRecord[]> {
  return runBrowserImportWizard()
}

export async function runBrowserImportWizard(): Promise<BrowserShellProfileRecord[]> {
  const discovered = discoverBrowserImports()
  if (discovered.profiles.length === 0) {
    await dialog.showMessageBox({
      type: 'info',
      message: 'No browser profiles found',
      detail: 'Sol did not find any local Chrome, Safari, Arc, Dia, Firefox, or Brave profiles available to import on this Mac.',
    })
    return []
  }

  const bridge = createMacNativeSettingsBridge()
  if (!bridge.isAvailable()) {
    throw new Error('The macOS native browser import dialog is unavailable.')
  }

  const browserCards = buildBrowserCards(discovered.profiles)
  const result = bridge.showBrowserImportDialog({
    profileCount: discovered.profiles.length,
    browserCount: browserCards.length,
    browserCards,
    passwordPromptCount: discovered.profiles.length,
    passwordPromptImagePath: resolveBrowserShellAssetPath(
      'settings/browser-import/password-import-allow.png',
    ),
    safariExportImagePath: resolveBrowserShellAssetPath(
      'settings/browser-import/safari-export-menu.png',
    ),
    targetAppName: 'Sol',
  })

  if (!result.confirmed) {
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
    bridge.closeBrowserImportDialog()
    return []
  }
  selectedProfiles = refreshDiaPinnedTabsForSelectedProfiles(selectedProfiles)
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
    bridge.showBrowserImportProgress({
      includeSecrets: progressItems.some((item) => item.requiresPasswordImport === true),
      importItemIds: progressItems.map((item) => item.id),
    })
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
      downloadHistory: isChromiumImportSource(profile.browser) &&
        profileSupportsSurface(profile, 'downloadHistory'),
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
        message: 'Password import needs permission to continue',
        detail: secretAccessWarnings.slice(0, 4).join('\n'),
      })
      bridge.closeBrowserImportDialog()
      return []
    }
    secretImportAvailableSources = new Set(secretAccess.availableSources)
  }

  const importInputProfiles = selectedProfiles.map((profile) => ({
    sourceBrowser: profile.browser,
    sourceProfilePath: sourcePathForImportInput(profile, result.safariArchivePath),
    sourceUserDataPath: profile.userDataPath,
    sourceProfileName: profile.profileName,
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
  const preferredImportedProfile = importedProfileForSource(
    importResult,
    preferredSelectedProfile,
    result.safariArchivePath,
  )
  const prioritizedImportedProfiles = prioritizeImportedProfiles(importedProfiles, preferredImportedProfile)
  if (shouldOverwriteDuplicates) {
    removeOverwrittenProfiles(duplicateProfiles, prioritizedImportedProfiles)
  }

  const warningLines = browserImportWarningLines(importResult)
  const warningCount = warningLines.length
  if (warningCount > 0) {
    await dialog.showMessageBox({
      type: 'warning',
      message: 'Browser import completed with warnings',
      detail: browserImportWarningDetail(importResult),
    })
  }

  return prioritizedImportedProfiles
}
