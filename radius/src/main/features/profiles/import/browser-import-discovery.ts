import { execFile } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'

import type {
  BrowserImportAvailability,
  BrowserImportSource,
  BrowserImportSurface,
  BrowserShellImportedTabsSnapshot,
  DiscoveredBrowserImportProfile,
  DiscoverBrowserImportsResult,
} from '@shared/profiles/contracts'
import {
  chromiumExtensionCount,
  discoverBrowserProfiles as discoverPackagedBrowserProfiles,
} from '@inspector/profile-extractor'

import { readChromiumLastTabsSnapshot } from './chromium-session-import.ts'
import { toRadiusDiscoverBrowserImportsResult } from './lib/profile-extractor-radius-adapter.ts'

import { querySqliteSnapshot } from './browser-sqlite.ts'
import { getChromiumSafeStoragePassword } from './chromium-safe-storage.ts'
import { readDiaEncryptedPinnedTabsSnapshot } from './dia-sqlcipher-tabs.ts'

type ChromiumBrowserConfig = {
  source: Extract<BrowserImportSource, 'arc' | 'dia' | 'chrome' | 'brave'>
  name: string
  userDataPaths: string[]
  workspaceProfiles?: boolean
}

const execFileAsync = promisify(execFile)

const DISCOVERY_ORDER: BrowserImportSource[] = ['arc', 'dia', 'chrome', 'brave', 'safari', 'firefox']
const ARC_SYSTEM_PROFILE_NAME = '__ARC_SYSTEM_PROFILE'

const CHROMIUM_SURFACES: BrowserImportSurface[] = [
  'tabs',
  'tabGroups',
  'bookmarks',
  'history',
  'downloadHistory',
  'cookies',
  'passwords',
  'creditCards',
  'siteStorage',
  'preferences',
  'favicons',
  'extensions',
]

const CHROMIUM_PASSWORD_STORE_NAMES = ['Login Data For Account', 'Login Data'] as const

type LocalStateProfileInfo = {
  name?: string
  shortcut_name?: string
  gaia_name?: string
  user_name?: string
  email?: string
}

type ChromiumProfileState = {
  infoCache: Record<string, LocalStateProfileInfo>
  lastUsedProfileDirectoryName?: string
}

function sourceDisplayName(source: BrowserImportSource): string {
  switch (source) {
    case 'arc':
      return 'Arc'
    case 'dia':
      return 'Dia'
    case 'chrome':
      return 'Google Chrome'
    case 'brave':
      return 'Brave'
    case 'safari':
      return 'Safari'
    case 'firefox':
      return 'Firefox'
  }
}

function isArcSystemProfile(source: BrowserImportSource, value: string | undefined): boolean {
  return source === 'arc' && value === ARC_SYSTEM_PROFILE_NAME
}

function readJsonFile(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

function trimmedString(value?: string): string | undefined {
  const trimmed = value?.trim()
  return trimmed ? trimmed : undefined
}

function loadChromiumProfileState(userDataPath: string): ChromiumProfileState {
  const parsed = readJsonFile(join(userDataPath, 'Local State')) as {
    profile?: {
      info_cache?: Record<string, LocalStateProfileInfo>
      last_used?: string
    }
  } | null
  return {
    infoCache: parsed?.profile?.info_cache ?? {},
    ...(trimmedString(parsed?.profile?.last_used)
      ? { lastUsedProfileDirectoryName: trimmedString(parsed?.profile?.last_used) }
      : {}),
  }
}

function compareChromiumProfileDirectoryNames(
  a: string,
  b: string,
  lastUsedProfileDirectoryName?: string,
): number {
  if (lastUsedProfileDirectoryName) {
    if (a === lastUsedProfileDirectoryName && b !== lastUsedProfileDirectoryName) return -1
    if (b === lastUsedProfileDirectoryName && a !== lastUsedProfileDirectoryName) return 1
  }

  if (a === 'Default') return -1
  if (b === 'Default') return 1
  return a.localeCompare(b, undefined, { numeric: true })
}

function isChromiumImportSource(
  source: BrowserImportSource,
): source is Extract<BrowserImportSource, 'arc' | 'dia' | 'chrome' | 'brave'> {
  return source === 'arc' || source === 'dia' || source === 'chrome' || source === 'brave'
}

function accountDomainFromEmail(value?: string): string | undefined {
  const trimmed = trimmedString(value)
  if (!trimmed) return undefined
  const atIndex = trimmed.lastIndexOf('@')
  if (atIndex < 0 || atIndex === trimmed.length - 1) return undefined
  return trimmed.slice(atIndex + 1).toLowerCase()
}

function domainLikeProfileName(value?: string): string | undefined {
  const trimmed = trimmedString(value)
  if (!trimmed || trimmed.includes('@') || /\s/.test(trimmed) || !trimmed.includes('.')) {
    return undefined
  }
  return trimmed.toLowerCase()
}

function firstAccountName(value?: string): string | undefined {
  return trimmedString(value)?.split(/\s+/)[0]
}

function chromiumProfileDisplayName(
  metadata: LocalStateProfileInfo | undefined,
  directoryName: string,
): string {
  const metadataName = trimmedString(metadata?.name) ?? trimmedString(metadata?.shortcut_name)
  const accountDomain = accountDomainFromEmail(metadata?.user_name) ?? accountDomainFromEmail(metadata?.email)
  const metadataNameDomain = domainLikeProfileName(metadataName)
  const accountFirstName = firstAccountName(metadata?.gaia_name)

  if (
    metadataName &&
    metadataNameDomain &&
    accountDomain &&
    metadataNameDomain === accountDomain &&
    accountFirstName
  ) {
    return `${accountFirstName} (${accountDomain})`
  }

  return metadataName ?? trimmedString(metadata?.gaia_name) ?? directoryName
}

function disambiguateDiaProfileNames(
  profiles: readonly DiscoveredBrowserImportProfile[],
): DiscoveredBrowserImportProfile[] {
  const occurrenceByName = new Map<string, number>()
  const namesById = new Map<string, { displayName: string; sourceProfileName: string }>()
  const diaProfiles = profiles
    .filter((profile) => profile.browser === 'dia')
    .sort((a, b) => compareChromiumProfileDirectoryNames(
      basename(a.profilePath),
      basename(b.profilePath),
    ))

  for (const profile of diaProfiles) {
    const baseName = profile.profileName.trim() || basename(profile.profilePath)
    const normalizedName = baseName.trim().toLocaleLowerCase()
    const occurrence = (occurrenceByName.get(normalizedName) ?? 0) + 1
    occurrenceByName.set(normalizedName, occurrence)
    namesById.set(profile.id, {
      displayName: occurrence === 1 ? baseName : `${baseName} ${occurrence}`,
      sourceProfileName: baseName,
    })
  }

  return profiles.map((profile) => {
    const names = namesById.get(profile.id)
    return names
      ? {
          ...profile,
          profileName: names.displayName,
          sourceProfileName: names.sourceProfileName,
        }
      : profile
  })
}

function chromiumProfileDetail(
  metadata: LocalStateProfileInfo | undefined,
  profileName: string,
): string | undefined {
  return [metadata?.user_name, metadata?.email]
    .map(trimmedString)
    .find((value) => value && value !== profileName)
}

function hasAnyFile(path: string, names: readonly string[]): boolean {
  return names.some((name) => existsSync(join(path, name)))
}

function findExistingUserDataPath(paths: readonly string[]): string | null {
  return paths.find((path) => existsSync(path)) ?? null
}

function chromiumCookiePath(profilePath: string): string | null {
  const networkCookies = join(profilePath, 'Network', 'Cookies')
  if (existsSync(networkCookies)) return networkCookies
  const legacyCookies = join(profilePath, 'Cookies')
  return existsSync(legacyCookies) ? legacyCookies : null
}

function chromiumPasswordDbPaths(profilePath: string): string[] {
  return CHROMIUM_PASSWORD_STORE_NAMES
    .map((name) => join(profilePath, name))
    .filter((path) => existsSync(path))
}

function chromiumUsablePasswordCount(profilePath: string): number {
  let count = 0
  for (const loginDataPath of chromiumPasswordDbPaths(profilePath)) {
    try {
      const rows = querySqliteSnapshot(loginDataPath, `
        SELECT COUNT(*) AS count
        FROM logins
        WHERE blacklisted_by_user = 0
          AND length(username_value) > 0
          AND length(password_value) > 0
          AND (
            origin_url LIKE 'http://%'
            OR origin_url LIKE 'https://%'
            OR signon_realm LIKE 'http://%'
            OR signon_realm LIKE 'https://%'
          )
      `)
      count += Math.max(0, Number(rows[0]?.count ?? 0) || 0)
    } catch {
      // Ignore unreadable password stores; another store may still be importable.
    }
  }
  return count
}

function chromiumDownloadHistoryCount(profilePath: string): number {
  const historyPath = join(profilePath, 'History')
  if (!existsSync(historyPath)) return 0

  try {
    const rows = querySqliteSnapshot(historyPath, `
      SELECT COUNT(*) AS count
      FROM downloads
    `)
    return Math.max(0, Number(rows[0]?.count ?? 0) || 0)
  } catch {
    return 0
  }
}

function chromiumCreditCardCount(profilePath: string): number {
  const webDataPath = join(profilePath, 'Web Data')
  if (!existsSync(webDataPath)) return 0

  try {
    const rows = querySqliteSnapshot(webDataPath, `
      SELECT COUNT(*) AS count
      FROM credit_cards
    `)
    return Math.max(0, Number(rows[0]?.count ?? 0) || 0)
  } catch {
    return 0
  }
}

function chromiumAvailability(
  profilePath: string,
  tabsSnapshot?: BrowserShellImportedTabsSnapshot | null,
  source?: BrowserImportSource,
): BrowserImportAvailability[] {
  const hasDiaEncryptedTabsDb = source === 'dia' && existsSync(join(profilePath, 'tabs.db'))
  const hasSessionTabGroups = Boolean(tabsSnapshot?.groups.length)
  return CHROMIUM_SURFACES.map((surface) => {
    if (surface === 'cookies') {
      return {
        surface,
        available: chromiumCookiePath(profilePath) !== null,
        requiresUserConsent: true,
      }
    }
    if (surface === 'passwords') {
      return {
        surface,
        available: chromiumUsablePasswordCount(profilePath) > 0,
        requiresUserConsent: true,
      }
    }
    if (surface === 'creditCards') {
      return {
        surface,
        available: chromiumCreditCardCount(profilePath) > 0,
        requiresUserConsent: true,
      }
    }
    if (surface === 'history') return { surface, available: existsSync(join(profilePath, 'History')) }
    if (surface === 'downloadHistory') return { surface, available: chromiumDownloadHistoryCount(profilePath) > 0 }
    if (surface === 'bookmarks') return { surface, available: hasAnyFile(profilePath, ['Bookmarks', 'Bookmarks.json']) }
    if (surface === 'tabs') return { surface, available: Boolean(tabsSnapshot?.tabs.length) }
    if (surface === 'tabGroups') {
      return {
        surface,
        available: hasSessionTabGroups || hasDiaEncryptedTabsDb,
        ...(!hasSessionTabGroups && hasDiaEncryptedTabsDb
          ? {
              requiresUserConsent: true,
              warning: 'Dia encrypted tab groups require the Dia Safe Storage Keychain item.',
            }
          : {}),
      }
    }
    if (surface === 'siteStorage') {
      return {
        surface,
        available: ['Local Storage', 'IndexedDB', 'Service Worker', 'Session Storage'].some((name) =>
          existsSync(join(profilePath, name)),
        ),
      }
    }
    if (surface === 'preferences') return { surface, available: existsSync(join(profilePath, 'Preferences')) }
    if (surface === 'favicons') return { surface, available: existsSync(join(profilePath, 'Favicons')) }
    if (surface === 'extensions') return { surface, available: chromiumExtensionCount(profilePath) > 0 }
    return { surface, available: true }
  })
}

function supportedSurfaces(availability: readonly BrowserImportAvailability[]): BrowserImportSurface[] {
  return availability.filter((entry) => entry.available).map((entry) => entry.surface)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function valueAsString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function valueAsNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

function findFirstUrl(value: unknown): string | null {
  if (typeof value === 'string' && /^https?:\/\//i.test(value)) return value
  if (!isRecord(value) && !Array.isArray(value)) return null
  const children = Array.isArray(value) ? value : Object.values(value)
  for (const child of children) {
    const found = findFirstUrl(child)
    if (found) return found
  }
  return null
}

function recordValue(value: unknown, key: string): Record<string, unknown> | null {
  if (!isRecord(value)) return null
  const child = value[key]
  return isRecord(child) ? child : null
}

function objectEntriesFromMixedArray(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) {
    return value.flatMap((entry, index) => {
      if (!isRecord(entry)) return []
      const previousId = valueAsString(value[index - 1])
      return previousId && !valueAsString(entry.id)
        ? [{ ...entry, id: previousId }]
        : [entry]
    })
  }

  if (isRecord(value)) {
    return Object.entries(value).flatMap(([id, entry]) => {
      if (!isRecord(entry)) return []
      return valueAsString(entry.id) ? [entry] : [{ ...entry, id }]
    })
  }

  return []
}

function stringEntriesFromArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.map(valueAsString).filter((entry): entry is string => entry !== null)
    : []
}

type ArcWorkspaceSnapshot = {
  id: string
  name: string
  profileDirectoryName: string
  snapshot: BrowserShellImportedTabsSnapshot
}

type ArcTabCollectorState = {
  tabs: BrowserShellImportedTabsSnapshot['tabs']
  groups: Map<string, { name: string; tabIndexes: number[] }>
  splits: NonNullable<BrowserShellImportedTabsSnapshot['splits']>
  itemsById: Map<string, Record<string, unknown>>
  seenItemIds: Set<string>
  seenTabKeys: Map<string, number>
}

function arcImportedGroupId(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  return `imported-${slug || 'group'}`
}

function addArcImportedTab(
  state: ArcTabCollectorState,
  url: string,
  currentGroupName: string | null,
  pinned: boolean,
  title?: string,
  sourceId?: string,
): number | null {
  const normalizedUrl = url.trim()
  if (!normalizedUrl) return null

  const tabKey = sourceId ? `source:${sourceId}` : `url:${normalizedUrl}`
  const existingIndex = state.seenTabKeys.get(tabKey)
  if (existingIndex !== undefined) {
    if (pinned) state.tabs[existingIndex] = { ...state.tabs[existingIndex], pinned: true }
    return existingIndex
  }

  const groupId = currentGroupName ? arcImportedGroupId(currentGroupName) : undefined
  const tabIndex = state.tabs.length
  state.tabs.push({
    url: normalizedUrl,
    ...(title ? { title } : {}),
    ...(sourceId ? { sourceId } : {}),
    ...(groupId ? { groupId } : {}),
    ...(pinned ? { pinned: true } : {}),
  })
  state.seenTabKeys.set(tabKey, tabIndex)

  if (groupId && currentGroupName) {
    const group = state.groups.get(groupId) ?? { name: currentGroupName, tabIndexes: [] }
    group.tabIndexes.push(tabIndex)
    state.groups.set(groupId, group)
  }

  return tabIndex
}

function arcTabUrlFromItem(item: Record<string, unknown>): string | null {
  const data = recordValue(item, 'data')
  const tab = recordValue(data, 'tab')
  return valueAsString(tab?.savedURL)
    ?? valueAsString(tab?.url)
    ?? valueAsString(item.url)
    ?? findFirstUrl(tab ?? data ?? item)
}

function arcTabTitleFromItem(item: Record<string, unknown>): string | undefined {
  const data = recordValue(item, 'data')
  const tab = recordValue(data, 'tab')
  return valueAsString(tab?.savedTitle)
    ?? valueAsString(tab?.title)
    ?? valueAsString(item.title)
    ?? undefined
}

function arcSplitAxisFromView(splitView: Record<string, unknown>): 'horizontal' | 'vertical' {
  return valueAsString(splitView.layoutOrientation)?.toLowerCase() === 'vertical'
    ? 'vertical'
    : 'horizontal'
}

function arcSplitSizeByChildId(splitView: Record<string, unknown>): Map<string, number> {
  const sizesByChildId = new Map<string, number>()
  const factors = Array.isArray(splitView.itemWidthFactors) ? splitView.itemWidthFactors : []
  for (let index = 0; index < factors.length - 1; index += 2) {
    const childId = valueAsString(factors[index])
    const size = valueAsNumber(factors[index + 1])
    if (childId && size !== undefined && size > 0) sizesByChildId.set(childId, size)
  }
  return sizesByChildId
}

function arcSplitSizesFromView(
  splitView: Record<string, unknown>,
  childIds: readonly string[],
  childTabIndexGroups: readonly number[][],
): number[] | undefined {
  const sizesByChildId = arcSplitSizeByChildId(splitView)
  if (sizesByChildId.size === 0) return undefined

  const sizes: Array<number | undefined> = []
  for (const [childIndex, tabIndexes] of childTabIndexGroups.entries()) {
    if (tabIndexes.length === 0) continue
    if (tabIndexes.length > 1) return undefined
    sizes.push(sizesByChildId.get(childIds[childIndex] ?? ''))
  }
  if (sizes.length === 0 || sizes.every((size) => size === undefined)) return undefined

  let knownTotal = 0
  for (const size of sizes) knownTotal += size ?? 0
  const missingCount = sizes.filter((size) => size === undefined).length
  const missingSize = missingCount > 0
    ? Math.max(1 - knownTotal, 0) / missingCount
    : 0
  const filledSizes = sizes.map((size) => size ?? missingSize)
  let total = 0
  for (const size of filledSizes) total += size
  return total > 0 ? filledSizes.map((size) => size / total) : undefined
}

function arcSplitActiveTabIndex(
  splitView: Record<string, unknown>,
  childIds: readonly string[],
  childTabIndexGroups: readonly number[][],
): number | null {
  const focusItemId = valueAsString(splitView.focusItemID)
  if (!focusItemId) return null
  const childIndex = childIds.indexOf(focusItemId)
  return childIndex >= 0 ? childTabIndexGroups[childIndex]?.[0] ?? null : null
}

function collectArcItemById(
  itemId: string,
  state: ArcTabCollectorState,
  currentGroupName: string | null,
  pinned: boolean,
): number[] {
  if (state.seenItemIds.has(itemId)) return []
  state.seenItemIds.add(itemId)

  const item = state.itemsById.get(itemId)
  if (!item) return []

  const data = recordValue(item, 'data')
  const childIds = stringEntriesFromArray(item.childrenIds)
  const splitView = recordValue(data, 'splitView')

  if (splitView) {
    const childTabIndexGroups = childIds.map((childId) =>
      collectArcItemById(childId, state, currentGroupName, pinned),
    )
    const tabIndexes = childTabIndexGroups.flat()
    if (tabIndexes.length > 1) {
      const sizes = arcSplitSizesFromView(splitView, childIds, childTabIndexGroups)
      const activeTabIndex = arcSplitActiveTabIndex(splitView, childIds, childTabIndexGroups)
      state.splits.push({
        id: itemId,
        axis: arcSplitAxisFromView(splitView),
        tabIndexes,
        ...(sizes ? { sizes } : {}),
        ...(activeTabIndex !== null ? { activeTabIndex } : {}),
      })
    }
    return tabIndexes
  }

  const url = arcTabUrlFromItem(item)
  const title = valueAsString(item.title) ?? valueAsString(item.name)
  const isList = Boolean(recordValue(data, 'list')) || (childIds.length > 0 && title !== null)
  const nextGroupName = !url && isList && title ? title : currentGroupName
  const tabIndexes: number[] = []

  if (url) {
    const tabIndex = addArcImportedTab(state, url, currentGroupName, pinned, arcTabTitleFromItem(item), itemId)
    if (tabIndex !== null) tabIndexes.push(tabIndex)
  }

  for (const childId of childIds) {
    tabIndexes.push(...collectArcItemById(childId, state, nextGroupName, pinned))
  }

  return tabIndexes
}

function normalizeArcProfileDirectoryName(value: string | null): string | null {
  if (!value) return null
  const parts = value.replace(/[\\/]+$/, '').split(/[\\/]+/)
  return parts[parts.length - 1]?.trim() || value
}

function arcProfileDirectoryName(value: unknown, depth = 0): string | null {
  if (!isRecord(value) || depth > 2) return null
  if (value.default === true || value.default === 'default' || isRecord(value.default)) return 'Default'

  const nestedProfile = recordValue(value, 'profile')
  if (nestedProfile) {
    const nestedDirectoryName = arcProfileDirectoryName(nestedProfile, depth + 1)
    if (nestedDirectoryName) return nestedDirectoryName
  }

  const custom = recordValue(value, 'custom')
  const customValue = recordValue(custom, '_0')
  return normalizeArcProfileDirectoryName(
    valueAsString(customValue?.directoryBasename)
    ?? valueAsString(customValue?.profileDirectory)
    ?? valueAsString(customValue?.profilePath),
  )
}

function arcWorkspaceProfileDirectoryName(space: Record<string, unknown>): string {
  return arcProfileDirectoryName(space.profile)
    ?? arcProfileDirectoryName(space.customInfo)
    ?? 'Default'
}

function arcSidebarContainerRecord(container: Record<string, unknown>): Record<string, unknown> {
  if (container.items || container.spaces || container.topAppsContainerIDs) return container

  const global = recordValue(container, 'global')
  if (global && (global.items || global.spaces || global.topAppsContainerIDs)) return global

  for (const value of Object.values(container)) {
    if (isRecord(value) && (value.items || value.spaces || value.topAppsContainerIDs)) {
      return value
    }
  }

  return container
}

function arcTopAppContainerIdForSpace(
  container: Record<string, unknown>,
  space: Record<string, unknown>,
): string | null {
  const targetDirectoryName = arcWorkspaceProfileDirectoryName(space)
  if (!targetDirectoryName || !Array.isArray(container.topAppsContainerIDs)) return null

  const entries = container.topAppsContainerIDs
  for (let index = 0; index < entries.length - 1; index += 1) {
    const descriptor = entries[index]
    const containerId = valueAsString(entries[index + 1])
    if (!containerId) continue
    if (arcProfileDirectoryName(descriptor) === targetDirectoryName) return containerId
  }

  return null
}

function isArcPinnedContainerMarker(value: unknown): boolean {
  return value === 'pinned' || (isRecord(value) && Object.prototype.hasOwnProperty.call(value, 'pinned'))
}

function isArcUnpinnedContainerMarker(value: unknown): boolean {
  return value === 'unpinned' || (isRecord(value) && Object.prototype.hasOwnProperty.call(value, 'unpinned'))
}

function arcSpaceContainerRefs(space: Record<string, unknown>): Array<{ id: string; pinned: boolean }> {
  const refs: Array<{ id: string; pinned: boolean }> = []
  const addRefs = (value: unknown) => {
    if (!Array.isArray(value)) return
    for (let index = 0; index < value.length - 1; index += 1) {
      const id = valueAsString(value[index + 1])
      if (!id) continue
      if (isArcPinnedContainerMarker(value[index])) refs.push({ id, pinned: true })
      if (isArcUnpinnedContainerMarker(value[index])) refs.push({ id, pinned: false })
    }
  }

  addRefs(space.containerIDs)
  if (refs.length === 0) addRefs(space.newContainerIDs)
  return refs
}

function snapshotFromCollectedArcTabs(
  tabs: BrowserShellImportedTabsSnapshot['tabs'],
  groups: Map<string, { name: string; tabIndexes: number[] }>,
  splits: NonNullable<BrowserShellImportedTabsSnapshot['splits']> = [],
): BrowserShellImportedTabsSnapshot {
  const groupedTabIndexes = new Set([...groups.values()].flatMap((group) => group.tabIndexes))
  return {
    version: 1,
    tabs: tabs.map((tab, index) => {
      if (!groupedTabIndexes.has(index) || !tab.pinned) return tab
      const groupedTab = { ...tab }
      delete groupedTab.pinned
      return groupedTab
    }),
    groups: [...groups.entries()].map(([id, group]) => ({
      id,
      name: group.name,
      collapsed: false,
      createdAt: Date.now(),
      tabIndexes: group.tabIndexes,
    })),
    ...(splits.length > 0 ? { splits } : {}),
    activeTabIndex: tabs.length > 0 ? 0 : null,
  }
}

function snapshotWithLastSessionActiveTab(
  snapshot: BrowserShellImportedTabsSnapshot,
  sessionSnapshot: BrowserShellImportedTabsSnapshot | null,
): BrowserShellImportedTabsSnapshot {
  const activeSessionTab = sessionSnapshot?.tabs[sessionSnapshot.activeTabIndex ?? 0]
  if (!activeSessionTab) return snapshot

  const activeTabIndex = snapshot.tabs.findIndex((tab) => tab.url === activeSessionTab.url)
  return activeTabIndex >= 0
    ? { ...snapshot, activeTabIndex }
    : snapshot
}

function collectArcTabs(
  value: unknown,
  tabs: BrowserShellImportedTabsSnapshot['tabs'],
  groups: Map<string, { name: string; tabIndexes: number[] }>,
  currentGroupName: string | null = null,
): void {
  if (Array.isArray(value)) {
    for (const child of value) collectArcTabs(child, tabs, groups, currentGroupName)
    return
  }
  if (!isRecord(value)) return

  const title = valueAsString(value.title) ?? valueAsString(value.name)
  const childEntries = [
    value.children,
    value.items,
    value.tabs,
    value.pinnedTabs,
    value.sidebarItems,
  ].filter((entry) => Array.isArray(entry))

  const objectType = `${value.type ?? value.kind ?? value.containerType ?? ''}`.toLowerCase()
  const nextGroupName = childEntries.length > 0 && title && objectType.includes('folder')
    ? title
    : currentGroupName

  const url = findFirstUrl(value.url ?? value.href ?? value.tab ?? value.data)
  if (url) {
    const groupId = nextGroupName ? `imported-${nextGroupName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : undefined
    const tabIndex = tabs.length
    tabs.push({
      url,
      ...(groupId ? { groupId } : {}),
    })
    if (groupId && nextGroupName) {
      const group = groups.get(groupId) ?? { name: nextGroupName, tabIndexes: [] }
      group.tabIndexes.push(tabIndex)
      groups.set(groupId, group)
    }
  }

  for (const childArray of childEntries) {
    collectArcTabs(childArray, tabs, groups, nextGroupName)
  }
}

function arcLegacyWorkspaceSnapshots(parsed: Record<string, unknown>): ArcWorkspaceSnapshot[] {
  const rawSpaces = Array.isArray(parsed.spaces)
    ? parsed.spaces
    : Array.isArray(parsed.workspaces)
      ? parsed.workspaces
      : []

  return rawSpaces
    .map((space, index) => {
      if (!isRecord(space)) return null
      const tabs: BrowserShellImportedTabsSnapshot['tabs'] = []
      const groups = new Map<string, { name: string; tabIndexes: number[] }>()
      collectArcTabs(space, tabs, groups)
      if (tabs.length === 0) return null
      const name = valueAsString(space.title) ?? valueAsString(space.name) ?? `Arc Space ${index + 1}`
      if (isArcSystemProfile('arc', name)) return null
      return {
        id: valueAsString(space.id) ?? `arc-space-${index + 1}`,
        name,
        profileDirectoryName: arcWorkspaceProfileDirectoryName(space),
        snapshot: snapshotFromCollectedArcTabs(tabs, groups),
      }
    })
    .filter((space): space is ArcWorkspaceSnapshot => space !== null)
}

function arcSidebarWorkspaceSnapshots(parsed: Record<string, unknown>): ArcWorkspaceSnapshot[] {
  const sidebar = recordValue(parsed, 'sidebar')
  const containers = objectEntriesFromMixedArray(sidebar?.containers)
  const workspaces: ArcWorkspaceSnapshot[] = []
  const seenSpaceIds = new Set<string>()

  for (const rawContainer of containers) {
    const container = arcSidebarContainerRecord(rawContainer)
    const itemRecords = objectEntriesFromMixedArray(container.items)
    const itemsById = new Map<string, Record<string, unknown>>()
    for (const item of itemRecords) {
      const id = valueAsString(item.id)
      if (id) itemsById.set(id, item)
    }
    if (itemsById.size === 0) continue

    const spaces = objectEntriesFromMixedArray(container.spaces)
    for (const [index, space] of spaces.entries()) {
      const name = valueAsString(space.title) ?? valueAsString(space.name) ?? `Arc Space ${index + 1}`
      if (isArcSystemProfile('arc', name)) continue

      const id = valueAsString(space.id) ?? `arc-space-${index + 1}`
      if (seenSpaceIds.has(id)) continue
      seenSpaceIds.add(id)

      const tabs: BrowserShellImportedTabsSnapshot['tabs'] = []
      const groups = new Map<string, { name: string; tabIndexes: number[] }>()
      const state: ArcTabCollectorState = {
        tabs,
        groups,
        splits: [],
        itemsById,
        seenItemIds: new Set<string>(),
        seenTabKeys: new Map<string, number>(),
      }

      const topAppContainerId = arcTopAppContainerIdForSpace(container, space)
      if (topAppContainerId) {
        collectArcItemById(topAppContainerId, state, null, true)
      }
      const spaceContainerRefs = arcSpaceContainerRefs(space)
      for (const ref of spaceContainerRefs) {
        collectArcItemById(ref.id, state, null, ref.pinned)
      }
      const snapshot = snapshotFromCollectedArcTabs(tabs, groups, state.splits)
      workspaces.push({
        id,
        name,
        profileDirectoryName: arcWorkspaceProfileDirectoryName(space),
        snapshot,
      })
    }
  }

  return workspaces
}

function arcWorkspaceSnapshots(userDataPath: string): ArcWorkspaceSnapshot[] {
  const candidates = [
    join(dirname(userDataPath), 'StorableSidebar.json'),
    join(userDataPath, 'StorableSidebar.json'),
  ]
  const parsed = candidates
    .filter((candidate) => existsSync(candidate))
    .map(readJsonFile)
    .find((value) => value !== null)
  if (!isRecord(parsed)) return []

  const sidebarWorkspaces = arcSidebarWorkspaceSnapshots(parsed)
  return sidebarWorkspaces.length > 0 ? sidebarWorkspaces : arcLegacyWorkspaceSnapshots(parsed)
}

function diaContainerProfileId(container: Record<string, unknown>): string | null {
  const id = recordValue(container, 'id')
  return valueAsString(id?.profileID)
    ?? valueAsString(recordValue(id, 'profile')?._0)
    ?? valueAsString(container.profileID)
}

function diaProfileIdAliases(directoryName: string): Set<string> {
  const aliases = new Set<string>([directoryName])
  if (directoryName === 'Default') {
    // Dia historically used "Profile 1" for the default profile in its
    // app-owned profile containers while Chromium stores the same profile as
    // "Default".
    aliases.add('Profile 1')
  }
  return aliases
}

function isDiaPinnedContainer(container: Record<string, unknown>): boolean {
  const id = recordValue(container, 'id')
  const containerId = recordValue(id, 'container')
  return Boolean(
    containerId &&
      (
        Object.prototype.hasOwnProperty.call(containerId, 'favorites') ||
        Object.prototype.hasOwnProperty.call(containerId, 'pinned') ||
        Object.prototype.hasOwnProperty.call(containerId, 'topApp')
      ),
  )
}

function diaWebContentRecord(value: unknown): Record<string, unknown> | null {
  if (!isRecord(value)) return null
  const variant = recordValue(value, 'variant')
  const webContent = recordValue(variant, 'webContent')
  const nested = recordValue(webContent, '_0')
  return nested ?? webContent
}

function diaTabUrlFromEntry(entry: Record<string, unknown>): string | null {
  const webContent = diaWebContentRecord(entry)
  return valueAsString(webContent?.url)
    ?? valueAsString(webContent?._0)
    ?? valueAsString(entry.url)
    ?? findFirstUrl(entry)
}

function diaTabTitleFromEntry(entry: Record<string, unknown>): string | undefined {
  const webContent = diaWebContentRecord(entry)
  return valueAsString(webContent?.title)
    ?? valueAsString(entry.title)
    ?? undefined
}

function collectDiaPinnedTabsFromEntry(
  value: unknown,
  tabs: BrowserShellImportedTabsSnapshot['tabs'],
  seenUrls: Set<string>,
): void {
  if (Array.isArray(value)) {
    for (const entry of value) collectDiaPinnedTabsFromEntry(entry, tabs, seenUrls)
    return
  }
  if (!isRecord(value)) return

  const url = diaTabUrlFromEntry(value)
  if (url) {
    const normalizedUrl = url.trim()
    if (!seenUrls.has(normalizedUrl)) {
      const title = diaTabTitleFromEntry(value)
      const sourceId = valueAsString(value.id)
      seenUrls.add(normalizedUrl)
      tabs.push({
        url: normalizedUrl,
        ...(title ? { title } : {}),
        ...(sourceId ? { sourceId } : {}),
        pinned: true,
      })
    }
  }

  collectDiaPinnedTabsFromEntry(value.contents, tabs, seenUrls)
  collectDiaPinnedTabsFromEntry(value.tabs, tabs, seenUrls)
}

function diaPinnedTabsSnapshot(userDataPath: string, profileDirectoryName: string): BrowserShellImportedTabsSnapshot | null {
  const parsed = readJsonFile(join(dirname(userDataPath), 'StorableProfileContainers.json'))
  if (!isRecord(parsed)) return null

  const profileAliases = diaProfileIdAliases(profileDirectoryName)
  const tabs: BrowserShellImportedTabsSnapshot['tabs'] = []
  const seenUrls = new Set<string>()
  for (const container of objectEntriesFromMixedArray(parsed.containers)) {
    const profileId = diaContainerProfileId(container)
    if (profileId && !profileAliases.has(profileId)) continue
    if (!isDiaPinnedContainer(container)) continue
    collectDiaPinnedTabsFromEntry(container.tabs, tabs, seenUrls)
  }

  return tabs.length > 0
    ? {
        version: 1,
        tabs,
        groups: [],
        activeTabIndex: null,
      }
    : null
}

async function diaLivePinnedTabsSnapshot(
  options: { frontWindowOnly?: boolean } = {},
): Promise<BrowserShellImportedTabsSnapshot | null> {
  try {
    await execFileAsync('/usr/bin/pgrep', ['-x', 'Dia'], { timeout: 1_000 })
  } catch {
    return null
  }

  const script = `
set fieldDelimiter to ASCII character 31
set rowDelimiter to ASCII character 30
set output to ""
tell application "Dia"
  set frontWindowOnly to ${options.frontWindowOnly ? 'true' : 'false'}
  set didReadFrontWindow to false
  repeat with w in windows
    if frontWindowOnly and didReadFrontWindow then exit repeat
    set didReadFrontWindow to true
    repeat with t in tabs of w
      if isPinned of t then
        set output to output & (URL of t as text) & fieldDelimiter & (title of t as text) & fieldDelimiter & (id of t as text) & rowDelimiter
      end if
    end repeat
  end repeat
end tell
return output
`

  let output: string
  try {
    const result = await execFileAsync('/usr/bin/osascript', ['-e', script], {
      encoding: 'utf8',
      maxBuffer: 1024 * 1024,
      timeout: 3_000,
    })
    output = result.stdout
  } catch {
    return null
  }

  const tabs: BrowserShellImportedTabsSnapshot['tabs'] = []
  const seenUrls = new Set<string>()
  for (const row of output.split('\u001e')) {
    const [rawUrl, rawTitle, rawId] = row.split('\u001f')
    const url = valueAsString(rawUrl)
    if (!url || seenUrls.has(url)) continue
    seenUrls.add(url)
    const title = valueAsString(rawTitle)
    const sourceId = valueAsString(rawId)
    tabs.push({
      url,
      ...(title ? { title } : {}),
      ...(sourceId ? { sourceId } : {}),
      pinned: true,
    })
  }

  return tabs.length > 0
    ? {
        version: 1,
        tabs,
        groups: [],
        activeTabIndex: null,
      }
    : null
}

function normalizeDiaProfileLabel(value: string | undefined): string {
  return (value ?? '')
    .trim()
    .toLocaleLowerCase()
    .replace(/\u2026/g, '')
    .replace(/\s+/g, ' ')
}

function diaProfileTitleMatches(title: string | null, profileName: string): boolean {
  const normalizedTitle = normalizeDiaProfileLabel(title ?? '')
  const normalizedProfileName = normalizeDiaProfileLabel(profileName)
  if (!normalizedTitle || !normalizedProfileName) return false
  return normalizedTitle === normalizedProfileName ||
    normalizedTitle.startsWith(`${normalizedProfileName}:`)
}

async function diaFrontWindowTitle(): Promise<string | null> {
  const script = `
tell application "System Events"
  if not (exists process "Dia") then return ""
  tell process "Dia"
    if (count of windows) is 0 then return ""
    return name of window 1 as text
  end tell
end tell
`
  try {
    const { stdout } = await execFileAsync('/usr/bin/osascript', ['-e', script], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024,
      timeout: 2_000,
    })
    const output = stdout.trim()
    return output || null
  } catch {
    return null
  }
}

function snapshotHasUrlOverlap(
  snapshot: BrowserShellImportedTabsSnapshot | null,
  pinnedSnapshot: BrowserShellImportedTabsSnapshot | null,
): boolean {
  if (!snapshot?.tabs.length || !pinnedSnapshot?.tabs.length) return false
  const urls = new Set(snapshot.tabs.map((tab) => tab.url.trim()).filter(Boolean))
  return pinnedSnapshot.tabs.some((tab) => urls.has(tab.url.trim()))
}

function diaPinnedTabsSnapshotForProfile(
  userDataPath: string,
  profileDirectoryName: string,
  sessionSnapshot: BrowserShellImportedTabsSnapshot | null,
): BrowserShellImportedTabsSnapshot | null {
  const flushedPinnedSnapshot = diaPinnedTabsSnapshot(userDataPath, profileDirectoryName)
  return snapshotHasUrlOverlap(sessionSnapshot, flushedPinnedSnapshot) ? flushedPinnedSnapshot : null
}

export type DiaPinnedTabsRefreshResult = {
  profiles: DiscoveredBrowserImportProfile[]
  warnings: string[]
}

export type DiaPinnedTabsRefreshDependencies = {
  prepareSafeStoragePassword: () => Promise<string>
  readEncryptedPinnedTabsSnapshot: typeof readDiaEncryptedPinnedTabsSnapshot
  readLivePinnedTabsSnapshot: typeof diaLivePinnedTabsSnapshot
  readFrontWindowTitle: typeof diaFrontWindowTitle
}

const defaultDiaPinnedTabsRefreshDependencies: DiaPinnedTabsRefreshDependencies = {
  prepareSafeStoragePassword: () => getChromiumSafeStoragePassword('dia'),
  readEncryptedPinnedTabsSnapshot: readDiaEncryptedPinnedTabsSnapshot,
  readLivePinnedTabsSnapshot: diaLivePinnedTabsSnapshot,
  readFrontWindowTitle: diaFrontWindowTitle,
}

function hasDiaEncryptedTabsDatabase(profile: DiscoveredBrowserImportProfile): boolean {
  return profile.browser === 'dia' && Boolean(
    profile.userDataPath && existsSync(join(profile.userDataPath, basename(profile.profilePath), 'tabs.db')),
  )
}

function diaEncryptedTabsWarning(profile: DiscoveredBrowserImportProfile): string {
  return `Dia tabs for ${profile.profileName} could not be decrypted. Other selected data can still be imported.`
}

function diaLiveTabsAmbiguousWarning(): string {
  return 'Dia live tabs could not be matched to a unique selected profile. Other selected data can still be imported.'
}

export async function refreshDiaPinnedTabsForSelectedProfiles(
  profiles: readonly DiscoveredBrowserImportProfile[],
  dependencyOverrides: Partial<DiaPinnedTabsRefreshDependencies> = {},
): Promise<DiaPinnedTabsRefreshResult> {
  const dependencies = {
    ...defaultDiaPinnedTabsRefreshDependencies,
    ...dependencyOverrides,
  }
  const encryptedDiaProfiles = profiles.filter(hasDiaEncryptedTabsDatabase)
  let safeStoragePreparationFailed = false
  if (encryptedDiaProfiles.length > 0) {
    try {
      await dependencies.prepareSafeStoragePassword()
    } catch {
      safeStoragePreparationFailed = true
    }
  }

  const warnings: string[] = []
  const refreshedProfiles: DiscoveredBrowserImportProfile[] = []
  const liveFallbackCandidates: Array<{
    profileIndex: number
    profile: DiscoveredBrowserImportProfile
    sessionSnapshot: BrowserShellImportedTabsSnapshot
  }> = []

  for (const profile of profiles) {
    if (profile.browser !== 'dia') {
      refreshedProfiles.push(profile)
      continue
    }
    const sessionSnapshot = profile.pendingImportedTabsSnapshot
      ?? { version: 1, tabs: [], groups: [], activeTabIndex: null }

    let encryptedDiaSnapshot: BrowserShellImportedTabsSnapshot | null = null
    if (hasDiaEncryptedTabsDatabase(profile)) {
      if (safeStoragePreparationFailed) {
        warnings.push(diaEncryptedTabsWarning(profile))
      } else if (profile.userDataPath) {
        try {
          encryptedDiaSnapshot = await dependencies.readEncryptedPinnedTabsSnapshot(
            profile.userDataPath,
            basename(profile.profilePath),
          )
        } catch {
          warnings.push(diaEncryptedTabsWarning(profile))
        }
      }
    }
    if (encryptedDiaSnapshot) {
      refreshedProfiles.push({
        ...profile,
        pendingImportedTabsSnapshot: mergePinnedTabsByUrl(sessionSnapshot, encryptedDiaSnapshot),
      })
      continue
    }

    const profileIndex = refreshedProfiles.length
    refreshedProfiles.push(profile)
    liveFallbackCandidates.push({ profileIndex, profile, sessionSnapshot })
  }

  if (liveFallbackCandidates.length > 0) {
    const [livePinnedSnapshot, frontWindowTitle] = await Promise.all([
      dependencies.readLivePinnedTabsSnapshot({ frontWindowOnly: true }),
      dependencies.readFrontWindowTitle(),
    ])
    if (livePinnedSnapshot) {
      const overlappingCandidates = liveFallbackCandidates.filter(({ sessionSnapshot }) =>
        snapshotHasUrlOverlap(sessionSnapshot, livePinnedSnapshot)
      )
      const titleMatches = ({ profile }: typeof liveFallbackCandidates[number]) =>
        diaProfileTitleMatches(
          frontWindowTitle,
          profile.sourceProfileName ?? profile.profileName,
        )
      const titleCandidates = liveFallbackCandidates.filter(titleMatches)
      let matchingCandidate: typeof liveFallbackCandidates[number] | undefined
      if (overlappingCandidates.length === 1) {
        matchingCandidate = overlappingCandidates[0]
      } else if (overlappingCandidates.length > 1) {
        const overlappingTitleCandidates = overlappingCandidates.filter(titleMatches)
        if (overlappingTitleCandidates.length === 1) {
          matchingCandidate = overlappingTitleCandidates[0]
        } else {
          warnings.push(diaLiveTabsAmbiguousWarning())
        }
      } else if (titleCandidates.length === 1) {
        matchingCandidate = titleCandidates[0]
      } else if (titleCandidates.length > 1) {
        warnings.push(diaLiveTabsAmbiguousWarning())
      }
      if (matchingCandidate) {
        refreshedProfiles[matchingCandidate.profileIndex] = {
          ...matchingCandidate.profile,
          pendingImportedTabsSnapshot: mergePinnedTabsByUrl(
            matchingCandidate.sessionSnapshot,
            livePinnedSnapshot,
          ),
        }
      }
    }
  }

  return {
    profiles: refreshedProfiles,
    warnings,
  }
}

function mergePinnedTabsByUrl(
  snapshot: BrowserShellImportedTabsSnapshot,
  pinnedSnapshot: BrowserShellImportedTabsSnapshot | null,
): BrowserShellImportedTabsSnapshot {
  if (!pinnedSnapshot || (pinnedSnapshot.tabs.length === 0 && pinnedSnapshot.groups.length === 0)) return snapshot
  let changed = false
  const tabs = [...snapshot.tabs]
  const existingIndexesByUrl = new Map<string, number[]>()
  for (const [index, tab] of tabs.entries()) {
    const url = tab.url.trim()
    if (!url) continue
    const indexes = existingIndexesByUrl.get(url) ?? []
    indexes.push(index)
    existingIndexesByUrl.set(url, indexes)
  }

  const usedGroupedExistingIndexes = new Set<number>()
  const incomingIndexToMergedIndex = new Map<number, number>()

  for (const [incomingIndex, incomingTab] of pinnedSnapshot.tabs.entries()) {
    const url = incomingTab.url.trim()
    if (!url) continue

    const existingIndexes = existingIndexesByUrl.get(url) ?? []
    const groupedExistingIndexes = existingIndexes.filter((index) =>
      !usedGroupedExistingIndexes.has(index) &&
      (tabs[index]?.groupId === incomingTab.groupId || !tabs[index]?.groupId)
    )
    const existingIndex = incomingTab.groupId
      ? groupedExistingIndexes.find((index) => !tabs[index]?.pinned)
        ?? groupedExistingIndexes.find((index) => tabs[index]?.groupId === incomingTab.groupId)
      : existingIndexes[0]

    if (existingIndex !== undefined) {
      if (incomingTab.groupId) usedGroupedExistingIndexes.add(existingIndex)
      incomingIndexToMergedIndex.set(incomingIndex, existingIndex)
      const existingTab = tabs[existingIndex]
      if (!existingTab) continue
      const nextTab = {
        ...existingTab,
        ...(incomingTab.pinned && !existingTab.pinned ? { pinned: true } : {}),
        ...(incomingTab.groupId && existingTab.groupId !== incomingTab.groupId ? { groupId: incomingTab.groupId } : {}),
        ...(incomingTab.title && !existingTab.title ? { title: incomingTab.title } : {}),
        ...(incomingTab.sourceId && !existingTab.sourceId ? { sourceId: incomingTab.sourceId } : {}),
      }
      if (nextTab !== existingTab) {
        tabs[existingIndex] = nextTab
        changed = true
      }
      continue
    }

    const mergedIndex = tabs.length
    incomingIndexToMergedIndex.set(incomingIndex, mergedIndex)
    const indexes = existingIndexesByUrl.get(url) ?? []
    indexes.push(mergedIndex)
    existingIndexesByUrl.set(url, indexes)
    changed = true
    tabs.push({ ...incomingTab, url })
  }

  const groups = snapshot.groups.map((group) => ({
    ...group,
    tabIndexes: [...group.tabIndexes],
  }))
  const groupIndexesById = new Map(groups.map((group, index) => [group.id, index]))

  for (const incomingGroup of pinnedSnapshot.groups) {
    const mappedTabIndexes = incomingGroup.tabIndexes.flatMap((incomingIndex) => {
      const mappedIndex = incomingIndexToMergedIndex.get(incomingIndex)
      return mappedIndex === undefined ? [] : [mappedIndex]
    })
    if (mappedTabIndexes.length === 0) continue

    const existingGroupIndex = groupIndexesById.get(incomingGroup.id)
    if (existingGroupIndex !== undefined) {
      const existingGroup = groups[existingGroupIndex]
      if (!existingGroup) continue
      const tabIndexes = [...existingGroup.tabIndexes]
      for (const mappedIndex of mappedTabIndexes) {
        if (!tabIndexes.includes(mappedIndex)) tabIndexes.push(mappedIndex)
      }
      if (tabIndexes.length !== existingGroup.tabIndexes.length) {
        groups[existingGroupIndex] = { ...existingGroup, tabIndexes }
        changed = true
      }
      continue
    }

    groupIndexesById.set(incomingGroup.id, groups.length)
    groups.push({
      ...incomingGroup,
      tabIndexes: mappedTabIndexes,
    })
    changed = true
  }

  return changed ? { ...snapshot, tabs, groups } : snapshot
}

function discoverChromiumProfiles(config: ChromiumBrowserConfig): DiscoveredBrowserImportProfile[] {
  const userDataPath = findExistingUserDataPath(config.userDataPaths)
  if (!userDataPath) return []

  const profileState = loadChromiumProfileState(userDataPath)
  const profileInfo = profileState.infoCache
  const lastUsedProfileDirectoryName = profileState.lastUsedProfileDirectoryName
  const arcWorkspaces = config.source === 'arc' ? arcWorkspaceSnapshots(userDataPath) : []
  const directoryNames = new Set<string>(['Default'])
  for (const profileDir of Object.keys(profileInfo)) {
    if (profileDir && !isArcSystemProfile(config.source, profileDir)) directoryNames.add(profileDir)
  }

  let entries: string[] = []
  try {
    entries = readdirSync(userDataPath, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .filter((name) => name === 'Default' || /^Profile \d+$/.test(name))
  } catch {
    entries = []
  }
  for (const entry of entries) directoryNames.add(entry)

  const profiles: DiscoveredBrowserImportProfile[] = []
  const sessionSnapshots = new Map<string, BrowserShellImportedTabsSnapshot | null>()
  const sortedDirectoryNames = [...directoryNames].sort((a, b) =>
    compareChromiumProfileDirectoryNames(a, b, lastUsedProfileDirectoryName)
  )
  const existingProfileDirectoryNames = sortedDirectoryNames.filter((directoryName) =>
    !isArcSystemProfile(config.source, directoryName) &&
    existsSync(join(userDataPath, directoryName)),
  )
  const fallbackArcDirectoryName = existingProfileDirectoryNames.includes('Default')
    ? 'Default'
    : existingProfileDirectoryNames[0]
  const emittedArcWorkspaceIds = new Set<string>()

  const sessionSnapshotForProfile = (profilePath: string): BrowserShellImportedTabsSnapshot | null => {
    if (!sessionSnapshots.has(profilePath)) {
      sessionSnapshots.set(profilePath, readChromiumLastTabsSnapshot(profilePath))
    }
    return sessionSnapshots.get(profilePath) ?? null
  }

  const pushProfile = (directoryName: string, workspace?: ArcWorkspaceSnapshot): boolean => {
    if (isArcSystemProfile(config.source, directoryName)) return false
    const profilePath = join(userDataPath, directoryName)
    if (!existsSync(profilePath)) return false
    const metadata = profileInfo[directoryName]
    const profileName = chromiumProfileDisplayName(metadata, directoryName)
    if (isArcSystemProfile(config.source, profileName)) return false
    const profileDetail = chromiumProfileDetail(metadata, profileName)
    const rawSessionSnapshot = sessionSnapshotForProfile(profilePath)
    const sessionSnapshot = config.source === 'dia'
      ? mergePinnedTabsByUrl(
          rawSessionSnapshot ?? { version: 1, tabs: [], groups: [], activeTabIndex: null },
          diaPinnedTabsSnapshotForProfile(userDataPath, directoryName, rawSessionSnapshot),
        )
      : rawSessionSnapshot
    const pendingImportedTabsSnapshot = workspace?.snapshot?.tabs.length
      ? snapshotWithLastSessionActiveTab(workspace.snapshot, sessionSnapshot)
      : sessionSnapshot ?? undefined
    const availability = chromiumAvailability(profilePath, pendingImportedTabsSnapshot, config.source)
    profiles.push({
      id: workspace ? `${config.source}:${profilePath}:${workspace.id}` : `${config.source}:${profilePath}`,
      browser: config.source,
      browserName: config.name,
      profileName,
      ...(profileDetail ? { profileDetail } : {}),
      profilePath,
      userDataPath,
      ...(workspace
        ? {
            workspaceId: workspace.id,
            workspaceName: workspace.name,
          }
        : {}),
      ...(pendingImportedTabsSnapshot ? { pendingImportedTabsSnapshot } : {}),
      isWorkspaceProfile: Boolean(workspace),
      supportedSurfaces: supportedSurfaces(availability),
      availability,
      warnings: config.source === 'dia'
        ? ['Dia support uses Chromium-compatible profile detection and may need path updates as Dia evolves.']
        : [],
    })
    return true
  }

  for (const directoryName of sortedDirectoryNames) {
    if (config.source === 'arc' && arcWorkspaces.length > 0) {
      const workspacesForProfile = arcWorkspaces.filter((workspace) =>
        workspace.profileDirectoryName === directoryName,
      )
      for (const workspace of workspacesForProfile) {
        if (pushProfile(directoryName, workspace)) {
          emittedArcWorkspaceIds.add(workspace.id)
        }
      }
      continue
    }

    pushProfile(directoryName)
  }

  if (config.source === 'arc' && arcWorkspaces.length > 0 && fallbackArcDirectoryName) {
    for (const workspace of arcWorkspaces) {
      if (emittedArcWorkspaceIds.has(workspace.id)) continue
      const directoryName = existingProfileDirectoryNames.includes(workspace.profileDirectoryName)
        ? workspace.profileDirectoryName
        : fallbackArcDirectoryName
      if (pushProfile(directoryName, workspace)) {
        emittedArcWorkspaceIds.add(workspace.id)
      }
    }
  }

  return profiles
}

function discoverFirefoxProfiles(): DiscoveredBrowserImportProfile[] {
  const profilesPath = join(homedir(), 'Library', 'Application Support', 'Firefox', 'Profiles')
  if (!existsSync(profilesPath)) return []

  let entries: string[] = []
  try {
    entries = readdirSync(profilesPath, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
  } catch {
    return []
  }

  return entries.map((entry) => {
    const profilePath = join(profilesPath, entry)
    const availability: BrowserImportAvailability[] = [
      { surface: 'tabs', available: hasAnyFile(profilePath, ['sessionstore.jsonlz4']) || existsSync(join(profilePath, 'sessionstore-backups')) },
      { surface: 'bookmarks', available: existsSync(join(profilePath, 'places.sqlite')) },
      { surface: 'history', available: existsSync(join(profilePath, 'places.sqlite')) },
      { surface: 'cookies', available: existsSync(join(profilePath, 'cookies.sqlite')), requiresUserConsent: true },
      {
        surface: 'passwords',
        available: hasAnyFile(profilePath, ['logins.json', 'key4.db']),
        requiresUserConsent: true,
        warning: 'Firefox password import is limited to profiles without a primary password in v1.',
      },
    ]
    return {
      id: `firefox:${profilePath}`,
      browser: 'firefox',
      browserName: sourceDisplayName('firefox'),
      profileName: entry,
      profilePath,
      supportedSurfaces: supportedSurfaces(availability),
      availability,
      warnings: [],
    }
  })
}

function discoverSafariProfile(): DiscoveredBrowserImportProfile[] {
  const safariPath = join(homedir(), 'Library', 'Safari')
  const cookiePaths = [
    join(homedir(), 'Library', 'Containers', 'com.apple.Safari', 'Data', 'Library', 'Cookies', 'Cookies.binarycookies'),
    join(homedir(), 'Library', 'Cookies', 'Cookies.binarycookies'),
  ]
  if (!existsSync(safariPath) && !cookiePaths.some((path) => existsSync(path))) return []

  const availability: BrowserImportAvailability[] = [
    { surface: 'tabs', available: hasAnyFile(safariPath, ['LastSession.plist']) },
    { surface: 'tabGroups', available: hasAnyFile(safariPath, ['LastSession.plist']) },
    { surface: 'bookmarks', available: hasAnyFile(safariPath, ['Bookmarks.plist']) },
    { surface: 'history', available: hasAnyFile(safariPath, ['History.db']) },
    { surface: 'cookies', available: cookiePaths.some((path) => existsSync(path)), requiresUserConsent: true },
    {
      surface: 'passwords',
      available: true,
      requiresUserConsent: true,
      warning: 'Safari passwords require a user-selected Safari export archive.',
    },
  ]

  return [{
    id: `safari:${safariPath}`,
    browser: 'safari',
    browserName: sourceDisplayName('safari'),
    profileName: 'Default',
    profilePath: safariPath,
    supportedSurfaces: supportedSurfaces(availability),
    availability,
    warnings: ["Safari password import uses Safari's exported data archive."],
  }]
}

export function getChromiumCookiePathForProfile(profilePath: string): string | null {
  return chromiumCookiePath(profilePath)
}

export function browserImportSourceDisplayName(source: BrowserImportSource): string {
  return sourceDisplayName(source)
}

const PACKAGED_BROWSER_SOURCES = ['arc', 'dia', 'chrome', 'safari'] as const

function discoverPackagedBrowserImports(home: string): DiscoverBrowserImportsResult {
  const discovery = discoverPackagedBrowserProfiles({
    homeDir: home,
    browsers: [...PACKAGED_BROWSER_SOURCES],
  })
  const radiusDiscovery = toRadiusDiscoverBrowserImportsResult(discovery)
  return {
    profiles: radiusDiscovery.profiles,
    warnings: radiusDiscovery.warnings,
  }
}

export function discoverBrowserImports(): DiscoverBrowserImportsResult {
  const home = homedir()
  const packagedDiscovery = discoverPackagedBrowserImports(home)
  const legacySafariProfiles = packagedDiscovery.profiles.some((profile) => profile.browser === 'safari')
    ? []
    : discoverSafariProfile()
  const chromiumConfigs: ChromiumBrowserConfig[] = [
    {
      source: 'brave',
      name: sourceDisplayName('brave'),
      userDataPaths: [
        join(home, 'Library', 'Application Support', 'BraveSoftware', 'Brave-Browser'),
      ],
    },
  ]

  const profiles = disambiguateDiaProfileNames([
    ...packagedDiscovery.profiles,
    ...chromiumConfigs.flatMap(discoverChromiumProfiles),
    ...legacySafariProfiles,
    ...discoverFirefoxProfiles(),
  ]).sort((a, b) => {
    const sourceDelta = DISCOVERY_ORDER.indexOf(a.browser) - DISCOVERY_ORDER.indexOf(b.browser)
    if (sourceDelta !== 0) return sourceDelta
    if (a.browser === 'arc' && b.browser === 'arc' && (a.isWorkspaceProfile || b.isWorkspaceProfile)) {
      return 0
    }
    if (a.browser === b.browser && isChromiumImportSource(a.browser)) return 0
    if (a.profileName === 'Default') return -1
    if (b.profileName === 'Default') return 1
    return `${a.browserName}:${a.profileName}:${basename(dirname(a.profilePath))}`.localeCompare(
      `${b.browserName}:${b.profileName}:${basename(dirname(b.profilePath))}`,
      undefined,
      { numeric: true },
    )
  })

  return {
    profiles,
    warnings: packagedDiscovery.warnings,
  }
}
