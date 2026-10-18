import { execFileSync } from 'node:child_process'
import { createDecipheriv, createHash, createHmac, pbkdf2Sync } from 'node:crypto'
import {
  closeSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'

import type {
  BrowserDiscoveryResult,
  BrowserProfileExtraction,
  ChromiumLocalStateProfileInfo,
  ExtractableBrowser,
  ExtractedBookmarkFolder,
  ExtractedBookmarkNode,
  ExtractedAutofillSummary,
  ExtractedDownloadEntry,
  ExtractedDownloadSummary,
  ExtractedFaviconBitmap,
  ExtractedFaviconEntry,
  ExtractedFaviconSet,
  ExtractedCookieSet,
  ExtractedCookiePartitionKey,
  ExtractedCreditCardEntry,
  ExtractedCreditCardSet,
  ExtractedHistoryEntry,
  ExtractedHistorySummary,
  ExtractedHistoryVisit,
  ExtractedLiveWindow,
  ExtractedPasswordEntry,
  ExtractedPasswordSet,
  ExtractedProfileCandidate,
  ExtractedSiteStorageEntry,
  ExtractedSiteStorageInventory,
  ExtractedSiteStorageType,
  ExtractedTab,
  ExtractedTabsSnapshot,
  ExtractProfilesOptions,
  ProfileExtractorSurface,
  ProfileExtractorWarning,
  SurfaceAvailability,
} from './types.js'
import { chromiumExtensionCount } from './chromium-extensions.js'

const SESSION_SIGNATURE = 'SNSS'
const SESSION_HEADER_BYTES = 8

const COMMAND_TAB_RESTORE_UPDATE_NAVIGATION = 1
const COMMAND_TAB_RESTORE_SELECTED_NAVIGATION_IN_TAB = 4
const COMMAND_TAB_RESTORE_PINNED_STATE = 5
const COMMAND_SET_TAB_WINDOW = 0
const COMMAND_SET_TAB_INDEX_IN_WINDOW = 2
const COMMAND_UPDATE_TAB_NAVIGATION = 6
const COMMAND_SET_SELECTED_NAVIGATION_INDEX = 7
const COMMAND_SET_SELECTED_TAB_IN_INDEX = 8
const COMMAND_SET_PINNED_STATE = 12
const COMMAND_TAB_CLOSED = 16
const COMMAND_WINDOW_CLOSED = 17
const COMMAND_SET_ACTIVE_WINDOW = 20
const COMMAND_TAB_NAVIGATION_PATH_PRUNED = 24
const COMMAND_SET_TAB_GROUP = 25
const COMMAND_SET_TAB_GROUP_METADATA = 27
const COMMAND_SET_TAB_SPLIT = 36
const COMMAND_SET_TAB_SPLIT_METADATA = 37
const COMMAND_INITIAL_STATE_MARKER = 255

const SQLITE_CLI_CANDIDATES = ['/usr/bin/sqlite3', '/opt/homebrew/bin/sqlite3', 'sqlite3'] as const
const UNZIP_CLI_CANDIDATES = ['/usr/bin/unzip', 'unzip'] as const
const PYTHON_CANDIDATES = ['/usr/bin/python3', '/opt/homebrew/bin/python3', 'python3'] as const
const DIA_GRDB_CANDIDATES = [
  '/Applications/Dia.app/Contents/Frameworks/GRDB.framework/Versions/A/GRDB',
  '/Applications/Dia.app/Contents/Frameworks/GRDB.framework/GRDB',
] as const
const DIA_DATABASE_SALT_KEY = Buffer.from('iOe1Ue/XtonbieE/5m1nAgewvWQlePHRcKnoU10EyOM=', 'base64')
const DIA_PROFILE_SHORTCUTS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const
const ARC_SYSTEM_PROFILE_NAME = '__ARC_SYSTEM_PROFILE'
const DEFAULT_OSASCRIPT_TIMEOUT_MS = 2_000
const DEFAULT_KEYCHAIN_TIMEOUT_MS = 15_000
const CHROMIUM_EPOCH_OFFSET_MS = 11_644_473_600_000
const SAFARI_EPOCH_OFFSET_SECONDS = 978_307_200

type BrowserEngineKind = 'chromium' | 'webkit'

type BrowserSupportConfig = {
  source: ExtractableBrowser
  displayName: string
  engine: BrowserEngineKind
  sortIndex: number
  platformRoots: string[][]
  sourceMetadata: {
    platform: 'darwin'
    rootKind: 'userData' | 'profile'
    vendor: string
  }
}

type ChromiumBrowserConfig = {
  source: Extract<ExtractableBrowser, 'arc' | 'dia' | 'chrome'>
  name: string
  userDataPaths: string[]
}

type ChromiumSourceCategory =
  | 'localState'
  | 'preferences'
  | 'bookmarks'
  | 'history'
  | 'webData'
  | 'favicons'
  | 'cookies'
  | 'passwords'

type SafariSourceCategory =
  | 'bookmarks'
  | 'history'
  | 'lastSession'
  | 'browserState'
  | 'cloudTabs'
  | 'favicons'

type AcquisitionSession = {
  copyDirectory: (
    sourcePath: string,
    options?: { skipLockFiles?: boolean },
  ) => string
  copyFile: (
    sourcePath: string,
    options?: { includeSqliteSidecars?: boolean },
  ) => string
  cleanup: () => void
}

const BROWSER_SUPPORT_CONFIGS: BrowserSupportConfig[] = [
  {
    source: 'arc',
    displayName: 'Arc',
    engine: 'chromium',
    sortIndex: 0,
    platformRoots: [['Library', 'Application Support', 'Arc', 'User Data']],
    sourceMetadata: {
      platform: 'darwin',
      rootKind: 'userData',
      vendor: 'The Browser Company',
    },
  },
  {
    source: 'dia',
    displayName: 'Dia',
    engine: 'chromium',
    sortIndex: 1,
    platformRoots: [
      ['Library', 'Application Support', 'Dia', 'User Data'],
      ['Library', 'Application Support', 'Dia'],
      ['Library', 'Application Support', 'The Browser Company', 'Dia', 'User Data'],
    ],
    sourceMetadata: {
      platform: 'darwin',
      rootKind: 'userData',
      vendor: 'The Browser Company',
    },
  },
  {
    source: 'chrome',
    displayName: 'Google Chrome',
    engine: 'chromium',
    sortIndex: 2,
    platformRoots: [['Library', 'Application Support', 'Google', 'Chrome']],
    sourceMetadata: {
      platform: 'darwin',
      rootKind: 'userData',
      vendor: 'Google',
    },
  },
  {
    source: 'safari',
    displayName: 'Safari',
    engine: 'webkit',
    sortIndex: 3,
    platformRoots: [['Library', 'Safari']],
    sourceMetadata: {
      platform: 'darwin',
      rootKind: 'profile',
      vendor: 'Apple',
    },
  },
]

const BROWSER_SUPPORT_CONFIG_BY_SOURCE = new Map<ExtractableBrowser, BrowserSupportConfig>(
  BROWSER_SUPPORT_CONFIGS.map((config) => [config.source, config]),
)

const CHROMIUM_SOURCE_MAP: Record<ChromiumSourceCategory, readonly string[][]> = {
  localState: [['Local State']],
  preferences: [['Preferences']],
  bookmarks: [['Bookmarks'], ['Bookmarks.json']],
  history: [['History']],
  webData: [['Web Data']],
  favicons: [['Favicons']],
  cookies: [['Network', 'Cookies'], ['Cookies']],
  passwords: [['Login Data For Account'], ['Login Data']],
}

const SAFARI_SOURCE_MAP: Record<SafariSourceCategory, readonly string[][]> = {
  bookmarks: [['Bookmarks.plist']],
  history: [['History.db']],
  lastSession: [['LastSession.plist']],
  browserState: [['BrowserState.db']],
  cloudTabs: [['CloudTabs.db']],
  favicons: [['Favicon Cache', 'favicons.db'], ['WebpageIcons.db']],
}

type ChromiumProfileState = {
  infoCache: Record<string, ChromiumLocalStateProfileInfo>
  lastUsedProfileDirectoryName?: string
  raw?: Record<string, unknown>
}

type ParsedNavigation = {
  index: number
  url: string
  title?: string
}

type ParsedTab = {
  id: number
  windowId?: number
  visualIndex?: number
  selectedNavigationIndex?: number
  pinned?: boolean
  groupId?: string
  splitId?: string
  navigations: Map<number, ParsedNavigation>
}

type ParsedWindow = {
  id: number
  selectedTabIndex?: number
}

type ParsedGroup = {
  id: string
  name?: string
  collapsed?: boolean
}

type ParsedSplit = {
  id: string
  axis: 'horizontal' | 'vertical'
  ratio?: number
}

type ParsedSessionState = {
  tabsById: Map<number, ParsedTab>
  windowsById: Map<number, ParsedWindow>
  groupsById: Map<string, ParsedGroup>
  splitsById: Map<string, ParsedSplit>
  activeWindowId: number | null
  currentTabRestoreTabId: number | null
}

type ArcWorkspaceSnapshot = {
  id: string
  name: string
  profileDirectoryName: string
  snapshot: ExtractedTabsSnapshot
}

type ArcTabCollectorState = {
  tabs: ExtractedTabsSnapshot['tabs']
  groups: Map<string, { name: string; tabIndexes: number[] }>
  splits: NonNullable<ExtractedTabsSnapshot['splits']>
  itemsById: Map<string, Record<string, unknown>>
  seenItemIds: Set<string>
  seenTabKeys: Map<string, number>
}

type SqliteSnapshot = {
  path: string
  cleanup: () => void
}

type SafariArchiveData = {
  bookmarks: ExtractedBookmarkNode[]
  history?: ExtractedHistorySummary
  passwords: ExtractedPasswordEntry[]
  warnings: ProfileExtractorWarning[]
}

type InternalExtractOptions = ExtractProfilesOptions & {
  liveTabsCache?: Map<ExtractableBrowser, ExtractedLiveWindow[]>
  liveTabsWarningCache?: Map<ExtractableBrowser, ProfileExtractorWarning[]>
}

class PickleReader {
  private readonly data: Buffer
  private readonly endOffset: number
  private offset: number

  constructor(data: Buffer) {
    this.data = data
    const payloadSize = data.length >= 4 ? data.readUInt32LE(0) : 0
    const headerSize = data.length >= 4 && payloadSize <= data.length - 4
      ? data.length - payloadSize
      : 4
    this.endOffset = Math.min(data.length, headerSize + payloadSize)
    this.offset = headerSize
  }

  private advance(byteLength: number): number | null {
    if (byteLength < 0 || this.offset + byteLength > this.endOffset) {
      this.offset = this.endOffset
      return null
    }
    const start = this.offset
    this.offset = alignPickleOffset(this.offset + byteLength)
    if (this.offset > this.endOffset) this.offset = this.endOffset
    return start
  }

  readBool(): boolean | null {
    const offset = this.advance(1)
    return offset === null ? null : this.data[offset] !== 0
  }

  readInt32(): number | null {
    const offset = this.advance(4)
    return offset === null ? null : this.data.readInt32LE(offset)
  }

  readUInt32(): number | null {
    const offset = this.advance(4)
    return offset === null ? null : this.data.readUInt32LE(offset)
  }

  readUInt64(): bigint | null {
    const offset = this.advance(8)
    return offset === null ? null : this.data.readBigUInt64LE(offset)
  }

  readDouble(): number | null {
    const offset = this.advance(8)
    return offset === null ? null : this.data.readDoubleLE(offset)
  }

  readString(): string | null {
    const byteLength = this.readInt32()
    if (byteLength === null || byteLength < 0) return null
    const offset = this.advance(byteLength)
    return offset === null ? null : this.data.subarray(offset, offset + byteLength).toString('utf8')
  }

  readString16(): string | null {
    const charLength = this.readInt32()
    if (charLength === null || charLength < 0) return null
    const byteLength = charLength * 2
    const offset = this.advance(byteLength)
    return offset === null ? null : this.data.subarray(offset, offset + byteLength).toString('utf16le')
  }
}

function alignPickleOffset(offset: number): number {
  return (offset + 3) & ~3
}

function warning(input: ProfileExtractorWarning): ProfileExtractorWarning {
  const permissionMetadata = classifyProfileExtractorWarning(input)
  return {
    recoverable: true,
    ...input,
    ...permissionMetadata,
    code: permissionMetadata.code ?? input.code,
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function collectAndContinue<T>(
  warnings: ProfileExtractorWarning[],
  context: Pick<ProfileExtractorWarning, 'code' | 'browser' | 'surface' | 'path'> & {
    message: string
  },
  work: () => T,
  fallback: T,
): T {
  try {
    return work()
  } catch (error) {
    warnings.push(warning({
      code: context.code,
      message: `${context.message}: ${errorMessage(error)}`,
      ...(context.path ? { path: context.path } : {}),
      ...(context.browser ? { browser: context.browser } : {}),
      ...(context.surface ? { surface: context.surface } : {}),
    }))
    return fallback
  }
}

export function classifyProfileExtractorWarning(
  input: Pick<ProfileExtractorWarning, 'code' | 'message' | 'path' | 'surface' | 'browser'>,
): Partial<ProfileExtractorWarning> {
  const text = `${input.code}\n${input.message}\n${input.path ?? ''}`.toLowerCase()
  const hasPermissionDenial = [
    'operation not permitted',
    'permission denied',
    'authorization denied',
    'not authorized',
    'nscocoaerrordomain code=257',
  ].some((marker) => text.includes(marker))
  const timedOut = text.includes('etimedout') || text.includes('timed out')
  const safariProtectedPath = Boolean(
    input.path?.includes('/Library/Safari') ||
      input.path?.includes('/Library/Containers/com.apple.Safari'),
  )
  const safariProtectedReadFailure = safariProtectedPath &&
    ['plist_read_failed', 'sqlite_read_failed', 'sqlite_schema_read_failed'].includes(input.code) &&
    !text.includes('invalid')
  const chromeProtectedPath = Boolean(
    input.path?.includes('/Library/Application Support/Google/Chrome'),
  )

  if (input.browser === 'chrome' && chromeProtectedPath && hasPermissionDenial) {
    return {
      code: 'macos_chrome_data_access_required',
      permission: 'browserData',
      requiresUserConsent: true,
      suggestedAction: 'Choose the Chrome profile folder once, then retry discovery.',
    }
  }

  if (
    safariProtectedPath &&
    (hasPermissionDenial || safariProtectedReadFailure)
  ) {
    return {
      code: 'macos_full_disk_access_required',
      permission: 'fullDiskAccess',
      requiresUserConsent: true,
      suggestedAction: 'Grant Full Disk Access to the calling app, then rerun extraction.',
    }
  }

  if (
    input.surface === 'liveTabs' &&
    (
      hasPermissionDenial ||
      timedOut ||
      text.includes('-1743') ||
      text.includes('appleeventsd') ||
      text.includes('send apple events')
    )
  ) {
    return {
      code: timedOut ? 'macos_automation_timed_out' : 'macos_automation_permission_required',
      permission: 'automation',
      requiresUserConsent: true,
      suggestedAction: 'Allow the calling app to control the browser in System Settings > Privacy & Security > Automation, then rerun with live tabs enabled.',
    }
  }

  if (
    input.surface === 'diaPinnedTabs' &&
    (
      hasPermissionDenial ||
      timedOut ||
      text.includes('keychain') ||
      text.includes('find-generic-password') ||
      text.includes('safe storage')
    )
  ) {
    return {
      code: 'macos_keychain_access_required',
      permission: 'keychain',
      requiresUserConsent: true,
      suggestedAction: 'Approve the Dia Safe Storage Keychain prompt or unlock the login keychain, then rerun the selected extraction with keychain access enabled.',
    }
  }

  return {}
}

function pathExists(path: string): boolean {
  try {
    return existsSync(path)
  } catch {
    return false
  }
}

function pathReadable(path: string): boolean {
  let descriptor: number | null = null
  try {
    const stats = statSync(path)
    if (stats.isDirectory()) {
      readdirSync(path)
    } else {
      descriptor = openSync(path, 'r')
    }
    return true
  } catch {
    return false
  } finally {
    if (descriptor !== null) {
      try {
        closeSync(descriptor)
      } catch {
        // The readability probe already has its answer; cleanup must not mask it.
      }
    }
  }
}

function isPermissionDeniedError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const code = 'code' in error ? String(error.code) : ''
  return code === 'EPERM' || code === 'EACCES'
}

// A successful stat is not evidence that macOS permits opening another
// browser's data. Preserve permission errors before availability probes turn
// unreadable stores into unavailable surfaces.
function assertChromeImportPathsReadable(paths: readonly string[]): void {
  for (const path of paths) {
    let descriptor: number | null = null
    try {
      const stats = statSync(path)
      if (stats.isDirectory()) readdirSync(path)
      else descriptor = openSync(path, 'r')
    } catch (error) {
      if (isPermissionDeniedError(error)) throw error
      // Missing or invalid stores are handled by the normal availability checks.
    } finally {
      if (descriptor !== null) closeSync(descriptor)
    }
  }
}

function safeLstat(path: string): ReturnType<typeof lstatSync> | null {
  try {
    return lstatSync(path)
  } catch {
    return null
  }
}

function safeReadDirectory(path: string): string[] {
  try {
    return readdirSync(path)
  } catch {
    return []
  }
}

function safeReadFile(path: string): Buffer | null {
  try {
    return readFileSync(path)
  } catch {
    return null
  }
}

function readJsonFile(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

function readJsonObject(path: string, warnings: ProfileExtractorWarning[], surface?: ProfileExtractorSurface): Record<string, unknown> | null {
  try {
    const value = JSON.parse(readFileSync(path, 'utf8')) as unknown
    return isRecord(value) ? value : null
  } catch (error) {
    if (pathExists(path)) {
      warnings.push(warning({
        code: 'json_read_failed',
        message: `Could not read ${basename(path)}: ${errorMessage(error)}`,
        path,
        surface,
      }))
    }
    return null
  }
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

class PlistXmlReader {
  private readonly tokens: string[]
  private offset = 0

  constructor(xml: string) {
    this.tokens = xml
      .match(/<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|<[^>]+>|[^<]+/g)
      ?.filter((token) => token.trim().length > 0) ?? []
  }

  parse(): unknown {
    while (this.peek()?.startsWith('<?') || this.peek()?.startsWith('<!DOCTYPE') || this.peek()?.startsWith('<!--')) {
      this.offset += 1
    }
    if (this.peek() === '<plist version="1.0">' || this.peek()?.startsWith('<plist')) {
      this.offset += 1
      const value = this.parseValue()
      if (this.peek() === '</plist>') this.offset += 1
      return value
    }
    return this.parseValue()
  }

  private peek(): string | undefined {
    return this.tokens[this.offset]
  }

  private consume(): string {
    const token = this.tokens[this.offset]
    this.offset += 1
    if (token === undefined) throw new Error('Unexpected end of plist XML.')
    return token
  }

  private parseValue(): unknown {
    const token = this.consume()
    if (token === '<dict>') return this.parseDict()
    if (token === '<array>') return this.parseArray()
    if (token === '<dict/>') return {}
    if (token === '<array/>') return []
    if (token === '<true/>') return true
    if (token === '<false/>') return false
    if (token === '<string/>') return ''
    if (token === '<data/>') return ''
    if (token === '<integer/>') return 0
    if (token === '<real/>') return 0
    if (token === '<date/>') return ''
    if (token === '<string>') return this.parseTextElement('</string>')
    if (token === '<data>') return this.parseTextElement('</data>').replace(/\s+/g, '')
    if (token === '<date>') return this.parseTextElement('</date>')
    if (token === '<integer>') {
      const parsed = Number(this.parseTextElement('</integer>'))
      return Number.isFinite(parsed) ? parsed : 0
    }
    if (token === '<real>') {
      const parsed = Number(this.parseTextElement('</real>'))
      return Number.isFinite(parsed) ? parsed : 0
    }
    throw new Error(`Unsupported plist XML token ${token}.`)
  }

  private parseTextElement(endTag: string): string {
    let text = ''
    while (this.peek() !== endTag) {
      const token = this.consume()
      if (token.startsWith('<![CDATA[')) {
        text += token.slice('<![CDATA['.length, -']]>'.length)
      } else if (!token.startsWith('<!--')) {
        text += token
      }
    }
    this.consume()
    return decodeXmlEntities(text)
  }

  private parseDict(): Record<string, unknown> {
    const record: Record<string, unknown> = {}
    while (this.peek() !== '</dict>') {
      const keyOpen = this.consume()
      if (keyOpen !== '<key>') throw new Error(`Expected plist key, got ${keyOpen}.`)
      const key = this.parseTextElement('</key>')
      record[key] = this.parseValue()
    }
    this.consume()
    return record
  }

  private parseArray(): unknown[] {
    const values: unknown[] = []
    while (this.peek() !== '</array>') {
      values.push(this.parseValue())
    }
    this.consume()
    return values
  }
}

function readPlistXmlObject(path: string): Record<string, unknown> | null {
  const output = execFileSync('/usr/bin/plutil', ['-convert', 'xml1', '-o', '-', path], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    timeout: 10_000,
  })
  const parsed = new PlistXmlReader(output).parse()
  return isRecord(parsed) ? parsed : null
}

function readPlistObject(path: string, warnings: ProfileExtractorWarning[], surface?: ProfileExtractorSurface): Record<string, unknown> | null {
  if (!pathExists(path)) return null
  let jsonError: unknown = null
  try {
    const output = execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', path], {
      encoding: 'utf8',
      maxBuffer: 128 * 1024 * 1024,
      timeout: 10_000,
    })
    const parsed = JSON.parse(output) as unknown
    return isRecord(parsed) ? parsed : null
  } catch (error) {
    jsonError = error
  }

  try {
    return readPlistXmlObject(path)
  } catch (xmlError) {
    warnings.push(warning({
      code: 'plist_read_failed',
      message: `Could not read ${basename(path)} with plutil: ${errorMessage(xmlError)}; JSON fallback also failed: ${errorMessage(jsonError)}`,
      path,
      surface,
    }))
    return null
  }
}

function existingDirectory(paths: readonly string[]): string | null {
  return paths.find((path) => pathExists(path)) ?? null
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

function valueAsBoolean(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value
  const number = valueAsNumber(value)
  return number === undefined ? undefined : number !== 0
}

function partitionTopLevelSiteFromSerialized(value: string | undefined): string | undefined {
  if (!value) return undefined
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined
    return parsed.origin
  } catch {
    return undefined
  }
}

function chromiumPartitionKeyFromCookieRow(row: Record<string, unknown>): ExtractedCookiePartitionKey | undefined {
  const serializedPartitionKey = trimmedString(valueAsString(row.__partition_key) ?? undefined)
  const topLevelSite = trimmedString(valueAsString(row.__top_frame_site_key) ?? undefined) ??
    partitionTopLevelSiteFromSerialized(serializedPartitionKey)
  if (topLevelSite) {
    const hasCrossSiteAncestor = valueAsBoolean(row.__has_cross_site_ancestor)
    return {
      topLevelSite,
      ...(hasCrossSiteAncestor !== undefined ? { hasCrossSiteAncestor } : {}),
    }
  }
  return serializedPartitionKey
}

function trimmedString(value?: string): string | undefined {
  const trimmed = value?.trim()
  return trimmed ? trimmed : undefined
}

function browserSupportConfig(source: ExtractableBrowser): BrowserSupportConfig {
  const config = BROWSER_SUPPORT_CONFIG_BY_SOURCE.get(source)
  if (!config) {
    throw new Error(`Unsupported browser source: ${source}`)
  }
  return config
}

function browserSortIndex(source: ExtractableBrowser): number {
  return browserSupportConfig(source).sortIndex
}

function chromiumConfigs(home: string): ChromiumBrowserConfig[] {
  return BROWSER_SUPPORT_CONFIGS
    .filter((config): config is BrowserSupportConfig & { source: Extract<ExtractableBrowser, 'arc' | 'dia' | 'chrome'>; engine: 'chromium' } =>
      config.engine === 'chromium')
    .map((config) => ({
      source: config.source,
      name: config.displayName,
      userDataPaths: config.platformRoots.map((segments) => join(home, ...segments)),
    }))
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
  metadata: ChromiumLocalStateProfileInfo | undefined,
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

function chromiumProfileDetail(
  metadata: ChromiumLocalStateProfileInfo | undefined,
  profileName: string,
): string | undefined {
  return [metadata?.user_name, metadata?.email]
    .map(trimmedString)
    .find((value) => value && value !== profileName)
}

function loadChromiumProfileState(userDataPath: string): ChromiumProfileState {
  const parsed = readJsonFile(join(userDataPath, ...CHROMIUM_SOURCE_MAP.localState[0]))
  const state = isRecord(parsed) ? parsed : {}
  const profile = isRecord(state.profile) ? state.profile : {}
  return {
    infoCache: isRecord(profile.info_cache)
      ? profile.info_cache as Record<string, ChromiumLocalStateProfileInfo>
      : {},
    ...(trimmedString(typeof profile.last_used === 'string' ? profile.last_used : undefined)
      ? { lastUsedProfileDirectoryName: trimmedString(profile.last_used as string) }
      : {}),
    raw: state,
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

function isArcSystemProfile(source: ExtractableBrowser, value: string | undefined): boolean {
  return source === 'arc' && value === ARC_SYSTEM_PROFILE_NAME
}

function resolveSourcePaths(rootPath: string, paths: readonly string[][]): string[] {
  return paths.map((segments) => join(rootPath, ...segments))
}

function firstExistingPath(paths: readonly string[]): string | null {
  return paths.find((path) => pathExists(path)) ?? null
}

function firstReadablePath(paths: readonly string[]): string | null {
  return paths.find((path) => pathReadable(path)) ?? null
}

function chromiumSourcePaths(profilePath: string, category: ChromiumSourceCategory): string[] {
  return resolveSourcePaths(profilePath, CHROMIUM_SOURCE_MAP[category])
}

function chromiumSourcePath(profilePath: string, category: ChromiumSourceCategory): string | null {
  return firstExistingPath(chromiumSourcePaths(profilePath, category))
}

function safariSourcePaths(profilePath: string, category: SafariSourceCategory): string[] {
  return resolveSourcePaths(profilePath, SAFARI_SOURCE_MAP[category])
}

function safariSourcePath(profilePath: string, category: SafariSourceCategory): string | null {
  return firstExistingPath(safariSourcePaths(profilePath, category))
}

function chromiumCookiePath(profilePath: string): string | null {
  return firstReadablePath(chromiumSourcePaths(profilePath, 'cookies'))
}

function chromiumPasswordDbPaths(profilePath: string): string[] {
  return chromiumSourcePaths(profilePath, 'passwords')
    .filter((path) => pathReadable(path))
}

function isLockLikeFileName(fileName: string): boolean {
  const lower = fileName.toLowerCase()
  return (
    lower === 'lock' ||
    lower === 'lockfile' ||
    lower.endsWith('.lock')
  )
}

function createAcquisitionSession(prefix = 'profile-extractor'): AcquisitionSession {
  const rootPath = join(tmpdir(), `${prefix}-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`)
  mkdirSync(rootPath, { recursive: true })
  let counter = 0

  const nextTargetPath = (sourcePath: string): string => {
    counter += 1
    return join(rootPath, `${counter}-${basename(sourcePath)}`)
  }

  const copyDirectoryRecursive = (
    sourcePath: string,
    targetPath: string,
    skipLockFiles: boolean,
  ): void => {
    mkdirSync(targetPath, { recursive: true })
    for (const entry of safeReadDirectory(sourcePath)) {
      if (skipLockFiles && isLockLikeFileName(entry)) continue
      const sourceEntryPath = join(sourcePath, entry)
      const targetEntryPath = join(targetPath, entry)
      const stat = safeLstat(sourceEntryPath)
      if (!stat) continue
      if (stat.isSymbolicLink()) continue
      if (stat.isDirectory()) {
        copyDirectoryRecursive(sourceEntryPath, targetEntryPath, skipLockFiles)
        continue
      }
      try {
        copyFileSync(sourceEntryPath, targetEntryPath)
      } catch {
        // Best-effort acquisition copies tolerate transient profile writes.
      }
    }
  }

  return {
    copyFile: (sourcePath, options = {}) => {
      const targetPath = nextTargetPath(sourcePath)
      copyFileSync(sourcePath, targetPath)
      if (options.includeSqliteSidecars) {
        for (const suffix of ['-wal', '-shm']) {
          const sidecar = `${sourcePath}${suffix}`
          if (!pathExists(sidecar)) continue
          try {
            copyFileSync(sidecar, `${targetPath}${suffix}`)
          } catch {
            // SQLite sidecars can rotate while the browser is still running.
          }
        }
      }
      return targetPath
    },
    copyDirectory: (sourcePath, options = {}) => {
      const targetPath = nextTargetPath(sourcePath)
      copyDirectoryRecursive(sourcePath, targetPath, options.skipLockFiles === true)
      return targetPath
    },
    cleanup: () => {
      try {
        rmSync(rootPath, { recursive: true, force: true })
      } catch {
        // Best-effort temp cleanup.
      }
    },
  }
}

function copySqliteSnapshot(sourcePath: string): SqliteSnapshot {
  const session = createAcquisitionSession('profile-extractor-sqlite')
  const targetPath = session.copyFile(sourcePath, { includeSqliteSidecars: true })
  return {
    path: targetPath,
    cleanup: () => session.cleanup(),
  }
}

function querySqliteRows(dbPath: string, sql: string): Array<Record<string, unknown>> {
  let lastError: unknown = null
  for (const sqlitePath of SQLITE_CLI_CANDIDATES) {
    if (sqlitePath.startsWith('/') && !pathExists(sqlitePath)) continue
    try {
      const output = execFileSync(sqlitePath, ['-readonly', '-json', dbPath, sql], {
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024,
        timeout: 10_000,
      }).trim()
      return output ? JSON.parse(output) as Array<Record<string, unknown>> : []
    } catch (error) {
      lastError = error
    }
  }
  throw new Error(`Could not read ${basename(dbPath)} with sqlite3: ${errorMessage(lastError)}`)
}

function querySqliteSnapshot(dbPath: string, sql: string): Array<Record<string, unknown>> {
  const snapshot = copySqliteSnapshot(dbPath)
  try {
    return querySqliteRows(snapshot.path, sql)
  } finally {
    snapshot.cleanup()
  }
}

function sqliteIdentifier(value: string): string {
  return `"${value.replace(/"/g, '""')}"`
}

function sqliteStringLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

function sqliteTableExists(dbPath: string, tableName: string): boolean {
  try {
    const rows = querySqliteSnapshot(dbPath, `
      SELECT name
      FROM sqlite_master
      WHERE type = 'table'
        AND lower(name) = lower(${sqliteStringLiteral(tableName)})
      LIMIT 1
    `)
    return rows.length > 0
  } catch {
    return false
  }
}

function sqliteTableNames(dbPath: string): string[] {
  const rows = querySqliteSnapshot(dbPath, `
    SELECT name
    FROM sqlite_master
    WHERE type = 'table'
    ORDER BY name
  `)
  return rows
    .map((row) => valueAsString(row.name))
    .filter((entry): entry is string => entry !== null)
}

function findSqliteTable(dbPath: string, candidates: readonly string[]): string | null {
  try {
    const lowerToActual = new Map(sqliteTableNames(dbPath).map((name) => [name.toLowerCase(), name]))
    for (const candidate of candidates) {
      const found = lowerToActual.get(candidate.toLowerCase())
      if (found) return found
    }
    return null
  } catch {
    return null
  }
}

function sqliteTableColumns(dbPath: string, tableName: string): string[] {
  const rows = querySqliteSnapshot(dbPath, `PRAGMA table_info(${sqliteIdentifier(tableName)})`)
  return rows
    .map((row) => valueAsString(row.name))
    .filter((entry): entry is string => entry !== null)
}

function pickSqliteColumn(columns: readonly string[], candidates: readonly string[]): string | null {
  const lowerToActual = new Map(columns.map((column) => [column.toLowerCase(), column]))
  for (const candidate of candidates) {
    const found = lowerToActual.get(candidate.toLowerCase())
    if (found) return found
  }
  return null
}

function sqliteCount(
  dbPath: string,
  sql: string,
  warnings: ProfileExtractorWarning[],
  surface: ProfileExtractorSurface,
): number {
  if (!pathExists(dbPath)) return 0
  try {
    const rows = querySqliteSnapshot(dbPath, sql)
    return Math.max(0, Number(rows[0]?.count ?? 0) || 0)
  } catch (error) {
    warnings.push(warning({
      code: 'sqlite_read_failed',
      message: `Could not read ${basename(dbPath)}: ${errorMessage(error)}`,
      path: dbPath,
      surface,
    }))
    return 0
  }
}

function sqliteTableCount(dbPath: string, tableName: string): number {
  if (!pathExists(dbPath) || !sqliteTableExists(dbPath, tableName)) return 0
  const rows = querySqliteSnapshot(dbPath, `SELECT COUNT(*) AS count FROM ${sqliteIdentifier(tableName)}`)
  return Math.max(0, Number(rows[0]?.count ?? 0) || 0)
}

function safeSqliteTableCount(dbPath: string, tableName: string): number {
  try {
    return sqliteTableCount(dbPath, tableName)
  } catch {
    return 0
  }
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
      // Discovery intentionally does not unlock or decrypt secrets.
    }
  }
  return count
}

function chromiumHistorySummary(profilePath: string, warnings: ProfileExtractorWarning[]): ExtractedHistorySummary | undefined {
  const historyPath = chromiumSourcePath(profilePath, 'history')
  if (!historyPath || !pathExists(historyPath)) return undefined
  try {
    const rows = querySqliteSnapshot(historyPath, `
      SELECT
        id AS __id,
        url AS __url,
        title AS __title,
        visit_count AS __visit_count,
        typed_count AS __typed_count,
        hidden AS __hidden,
        CASE
          WHEN last_visit_time > 0 THEN (last_visit_time / 1000) - ${CHROMIUM_EPOCH_OFFSET_MS}
          ELSE NULL
        END AS __last_visit_time
      FROM urls
      WHERE length(url) > 0
      ORDER BY last_visit_time DESC, id DESC
    `)
    const entries: ExtractedHistoryEntry[] = []
    const entriesById = new Map<string, ExtractedHistoryEntry>()
    let latestVisitTime: number | undefined

    for (const row of rows) {
      const url = valueAsString(row.__url)
      if (!url || !isImportableRestoredUrl(url)) continue
      const id = valueAsString(row.__id) ?? valueAsNumber(row.__id)?.toString()
      const lastVisitTime = valueAsNumber(row.__last_visit_time)
      if (lastVisitTime && (!latestVisitTime || lastVisitTime > latestVisitTime)) {
        latestVisitTime = lastVisitTime
      }
      const entry: ExtractedHistoryEntry = {
        ...(id ? { id } : {}),
        url,
        ...(valueAsString(row.__title) ? { title: valueAsString(row.__title) ?? undefined } : {}),
        ...(valueAsNumber(row.__visit_count) !== undefined ? { visitCount: valueAsNumber(row.__visit_count) } : {}),
        ...(valueAsNumber(row.__typed_count) !== undefined ? { typedCount: valueAsNumber(row.__typed_count) } : {}),
        ...(lastVisitTime ? { lastVisitTime } : {}),
        ...(valueAsBoolean(row.__hidden) !== undefined ? { hidden: valueAsBoolean(row.__hidden) } : {}),
      }
      entries.push(entry)
      if (id) entriesById.set(id, entry)
    }

    if (entriesById.size > 0 && sqliteTableExists(historyPath, 'visits')) {
      const visits = querySqliteSnapshot(historyPath, `
        SELECT
          id AS __id,
          url AS __url_id,
          from_visit AS __from_visit,
          transition AS __transition,
          visit_duration AS __visit_duration,
          CASE
            WHEN visit_time > 0 THEN (visit_time / 1000) - ${CHROMIUM_EPOCH_OFFSET_MS}
            ELSE NULL
          END AS __visit_time
        FROM visits
        ORDER BY visit_time DESC, id DESC
      `)
      for (const row of visits) {
        const urlId = valueAsString(row.__url_id) ?? valueAsNumber(row.__url_id)?.toString()
        if (!urlId) continue
        const entry = entriesById.get(urlId)
        if (!entry) continue
        const visit: ExtractedHistoryVisit = {
          ...(valueAsString(row.__id) ? { id: valueAsString(row.__id) ?? undefined } : {}),
          ...(valueAsNumber(row.__visit_time) ? { visitTime: valueAsNumber(row.__visit_time) } : {}),
          ...(valueAsNumber(row.__transition) !== undefined ? { transition: valueAsNumber(row.__transition) } : {}),
          ...(valueAsNumber(row.__visit_duration) !== undefined ? { visitDuration: valueAsNumber(row.__visit_duration) } : {}),
          ...(valueAsString(row.__from_visit) ? { fromVisitId: valueAsString(row.__from_visit) ?? undefined } : {}),
        }
        entry.visits = entry.visits ? [...entry.visits, visit] : [visit]
      }
    }

    return {
      count: entries.length,
      ...(latestVisitTime ? { latestVisitTime } : {}),
      entries,
    }
  } catch (error) {
    warnings.push(warning({
      code: 'sqlite_read_failed',
      message: `Could not read Chrome-compatible History: ${errorMessage(error)}`,
      path: historyPath,
      surface: 'history',
    }))
    return undefined
  }
}

function sqliteSelectedColumn(columns: readonly string[], candidates: readonly string[], alias: string): string {
  const column = pickSqliteColumn(columns, candidates)
  return column ? `${sqliteIdentifier(column)} AS ${alias}` : `NULL AS ${alias}`
}

function sqliteHexColumn(columns: readonly string[], candidates: readonly string[], alias: string): string {
  const column = pickSqliteColumn(columns, candidates)
  return column ? `hex(${sqliteIdentifier(column)}) AS ${alias}` : `NULL AS ${alias}`
}

function sqliteChromiumTimeColumn(columns: readonly string[], candidates: readonly string[], alias: string): string {
  const column = pickSqliteColumn(columns, candidates)
  if (!column) return `NULL AS ${alias}`
  return `
    CASE
      WHEN ${sqliteIdentifier(column)} > 0 THEN (${sqliteIdentifier(column)} / 1000) - ${CHROMIUM_EPOCH_OFFSET_MS}
      ELSE NULL
    END AS ${alias}
  `
}

function chromiumTimeUsecToUnixMs(value: unknown): number | undefined {
  const usec = valueAsNumber(value)
  if (usec === undefined || usec <= 0) return undefined
  return Math.floor(usec / 1000) - CHROMIUM_EPOCH_OFFSET_MS
}

function bestEffortBrowserTimestampToUnixMs(value: unknown): number | undefined {
  const number = valueAsNumber(value)
  if (number === undefined || number <= 0) return undefined
  if (number > 10_000_000_000_000) return Math.floor(number / 1000) - CHROMIUM_EPOCH_OFFSET_MS
  if (number > 10_000_000_000) return Math.floor(number)
  if (number > 1_000_000_000) return Math.floor(number * 1000)
  if (number > 100_000_000) return Math.floor((number + SAFARI_EPOCH_OFFSET_SECONDS) * 1000)
  return Math.floor(number)
}

function chromiumDownloadHistorySummary(profilePath: string, warnings: ProfileExtractorWarning[]): ExtractedDownloadSummary | undefined {
  const historyPath = chromiumSourcePath(profilePath, 'history')
  if (!historyPath || !pathExists(historyPath)) return undefined
  if (!sqliteTableExists(historyPath, 'downloads')) return { count: 0, entries: [] }

  try {
    const columns = sqliteTableColumns(historyPath, 'downloads')
    const idColumn = pickSqliteColumn(columns, ['id'])
    const selectedColumns = [
      idColumn ? `${sqliteIdentifier(idColumn)} AS __id` : 'rowid AS __id',
      sqliteSelectedColumn(columns, ['current_path'], '__current_path'),
      sqliteSelectedColumn(columns, ['target_path'], '__target_path'),
      sqliteChromiumTimeColumn(columns, ['start_time'], '__start_time'),
      sqliteChromiumTimeColumn(columns, ['end_time'], '__end_time'),
      sqliteSelectedColumn(columns, ['received_bytes'], '__received_bytes'),
      sqliteSelectedColumn(columns, ['total_bytes'], '__total_bytes'),
      sqliteSelectedColumn(columns, ['state'], '__state'),
      sqliteSelectedColumn(columns, ['danger_type'], '__danger_type'),
      sqliteSelectedColumn(columns, ['interrupt_reason'], '__interrupt_reason'),
      sqliteSelectedColumn(columns, ['opened'], '__opened'),
      sqliteSelectedColumn(columns, ['referrer'], '__referrer'),
      sqliteSelectedColumn(columns, ['site_url'], '__site_url'),
      sqliteSelectedColumn(columns, ['tab_url'], '__tab_url'),
      sqliteSelectedColumn(columns, ['tab_referrer_url'], '__tab_referrer_url'),
      sqliteSelectedColumn(columns, ['mime_type'], '__mime_type'),
      sqliteSelectedColumn(columns, ['original_mime_type'], '__original_mime_type'),
    ]

    const rows = querySqliteSnapshot(historyPath, `
      SELECT ${selectedColumns.join(', ')}
      FROM downloads
      ORDER BY COALESCE(${sqliteIdentifier(pickSqliteColumn(columns, ['start_time']) ?? idColumn ?? 'rowid')}, 0) DESC, __id DESC
    `)

    const urlChains = new Map<string, string[]>()
    if (sqliteTableExists(historyPath, 'downloads_url_chains')) {
      for (const row of querySqliteSnapshot(historyPath, `
        SELECT id AS __id, chain_index AS __chain_index, url AS __url
        FROM downloads_url_chains
        WHERE length(url) > 0
        ORDER BY id, chain_index
      `)) {
        const id = valueAsString(row.__id) ?? valueAsNumber(row.__id)?.toString()
        const url = valueAsString(row.__url)
        if (!id || !url) continue
        const chain = urlChains.get(id) ?? []
        chain.push(url)
        urlChains.set(id, chain)
      }
    }

    const entries: ExtractedDownloadEntry[] = rows.map((row) => {
      const id = valueAsString(row.__id) ?? valueAsNumber(row.__id)?.toString()
      return {
        ...(id ? { id } : {}),
        ...(valueAsString(row.__current_path) ? { currentPath: valueAsString(row.__current_path) ?? undefined } : {}),
        ...(valueAsString(row.__target_path) ? { targetPath: valueAsString(row.__target_path) ?? undefined } : {}),
        ...(valueAsNumber(row.__start_time) ? { startTime: valueAsNumber(row.__start_time) } : {}),
        ...(valueAsNumber(row.__end_time) ? { endTime: valueAsNumber(row.__end_time) } : {}),
        ...(valueAsNumber(row.__received_bytes) !== undefined ? { receivedBytes: valueAsNumber(row.__received_bytes) } : {}),
        ...(valueAsNumber(row.__total_bytes) !== undefined ? { totalBytes: valueAsNumber(row.__total_bytes) } : {}),
        ...(valueAsNumber(row.__state) !== undefined ? { state: valueAsNumber(row.__state) } : {}),
        ...(valueAsNumber(row.__danger_type) !== undefined ? { dangerType: valueAsNumber(row.__danger_type) } : {}),
        ...(valueAsNumber(row.__interrupt_reason) !== undefined ? { interruptReason: valueAsNumber(row.__interrupt_reason) } : {}),
        ...(valueAsBoolean(row.__opened) !== undefined ? { opened: valueAsBoolean(row.__opened) } : {}),
        ...(valueAsString(row.__referrer) ? { referrer: valueAsString(row.__referrer) ?? undefined } : {}),
        ...(valueAsString(row.__site_url) ? { siteUrl: valueAsString(row.__site_url) ?? undefined } : {}),
        ...(valueAsString(row.__tab_url) ? { tabUrl: valueAsString(row.__tab_url) ?? undefined } : {}),
        ...(valueAsString(row.__tab_referrer_url) ? { tabReferrerUrl: valueAsString(row.__tab_referrer_url) ?? undefined } : {}),
        ...(valueAsString(row.__mime_type) ? { mimeType: valueAsString(row.__mime_type) ?? undefined } : {}),
        ...(valueAsString(row.__original_mime_type) ? { originalMimeType: valueAsString(row.__original_mime_type) ?? undefined } : {}),
        ...(id && urlChains.get(id)?.length ? { urlChain: urlChains.get(id) } : {}),
      }
    })
    return { count: entries.length, entries }
  } catch (error) {
    warnings.push(warning({
      code: 'sqlite_read_failed',
      message: `Could not read Chrome-compatible download history: ${errorMessage(error)}`,
      path: historyPath,
      surface: 'downloadHistory',
    }))
    return undefined
  }
}

function chromiumAutofillSummary(profilePath: string, warnings?: ProfileExtractorWarning[]): ExtractedAutofillSummary | undefined {
  const webDataPath = chromiumSourcePath(profilePath, 'webData')
  if (!webDataPath || !pathExists(webDataPath)) return undefined

  try {
    const summary: ExtractedAutofillSummary = {
      formEntryCount: sqliteTableCount(webDataPath, 'autofill'),
      addressCount: sqliteTableCount(webDataPath, 'addresses') + sqliteTableCount(webDataPath, 'autofill_profiles'),
      creditCardCount: sqliteTableCount(webDataPath, 'credit_cards'),
      maskedCreditCardCount: sqliteTableCount(webDataPath, 'masked_credit_cards'),
      plusAddressCount: sqliteTableCount(webDataPath, 'plus_addresses'),
    }
    return Object.values(summary).some((count) => count > 0) ? summary : undefined
  } catch (error) {
    warnings?.push(warning({
      code: 'sqlite_read_failed',
      message: `Could not read Chromium Web Data autofill summary: ${errorMessage(error)}`,
      path: webDataPath,
      surface: 'autofill',
    }))
    return undefined
  }
}

function readChromiumCookies(
  profilePath: string,
  browser: ExtractableBrowser | undefined,
  secret: Buffer | null,
  warnings: ProfileExtractorWarning[],
): ExtractedCookieSet | undefined {
  const cookiePath = chromiumCookiePath(profilePath)
  if (!cookiePath || !secret) return undefined
  if (!sqliteTableExists(cookiePath, 'cookies')) return { count: 0, entries: [] }

  try {
    const columns = sqliteTableColumns(cookiePath, 'cookies')
    const rows = querySqliteSnapshot(cookiePath, `
      SELECT
        ${sqliteSelectedColumn(columns, ['host_key'], '__host')},
        ${sqliteSelectedColumn(columns, ['path'], '__path')},
        ${sqliteSelectedColumn(columns, ['name'], '__name')},
        ${sqliteSelectedColumn(columns, ['value'], '__value')},
        ${sqliteHexColumn(columns, ['encrypted_value'], '__encrypted_value_hex')},
        ${sqliteSelectedColumn(columns, ['is_secure'], '__is_secure')},
        ${sqliteSelectedColumn(columns, ['is_httponly'], '__is_httponly')},
        ${sqliteSelectedColumn(columns, ['has_expires'], '__has_expires')},
        ${sqliteSelectedColumn(columns, ['is_persistent'], '__is_persistent')},
        ${sqliteSelectedColumn(columns, ['samesite', 'same_site'], '__same_site')},
        ${sqliteSelectedColumn(columns, ['priority'], '__priority')},
        ${sqliteSelectedColumn(columns, ['top_frame_site_key'], '__top_frame_site_key')},
        ${sqliteSelectedColumn(columns, ['partition_key'], '__partition_key')},
        ${sqliteSelectedColumn(columns, ['has_cross_site_ancestor'], '__has_cross_site_ancestor')},
        ${sqliteSelectedColumn(columns, ['expires_utc'], '__expires_utc')},
        ${sqliteSelectedColumn(columns, ['creation_utc'], '__creation_utc')},
        ${sqliteSelectedColumn(columns, ['last_access_utc'], '__last_access_utc')}
      FROM cookies
    `)

    const entries = rows.flatMap((row) => {
      const host = valueAsString(row.__host)
      const name = valueAsString(row.__name)
      if (!host || !name) return []
      const partitionKey = chromiumPartitionKeyFromCookieRow(row)
      const plaintextValue = typeof row.__value === 'string' && row.__value.length > 0
        ? row.__value
        : decryptChromiumCookieString(row.__encrypted_value_hex, secret, host)
      return [{
        host,
        name,
        path: valueAsString(row.__path) ?? '/',
        value: plaintextValue,
        ...(valueAsBoolean(row.__is_secure) !== undefined ? { secure: valueAsBoolean(row.__is_secure) } : {}),
        ...(valueAsBoolean(row.__is_httponly) !== undefined ? { httpOnly: valueAsBoolean(row.__is_httponly) } : {}),
        ...(valueAsBoolean(row.__has_expires) !== undefined ? { hasExpire: valueAsBoolean(row.__has_expires) } : {}),
        ...(valueAsBoolean(row.__is_persistent) !== undefined ? { persistent: valueAsBoolean(row.__is_persistent) } : {}),
        ...(valueAsNumber(row.__same_site) !== undefined ? { sameSite: valueAsNumber(row.__same_site) } : {}),
        ...(valueAsNumber(row.__priority) !== undefined ? { priority: valueAsNumber(row.__priority) } : {}),
        ...(partitionKey ? { partitionKey } : {}),
        ...(chromiumTimeUsecToUnixMs(row.__expires_utc) ? { expiresAt: chromiumTimeUsecToUnixMs(row.__expires_utc) } : {}),
        ...(chromiumTimeUsecToUnixMs(row.__creation_utc) ? { createdAt: chromiumTimeUsecToUnixMs(row.__creation_utc) } : {}),
        ...(chromiumTimeUsecToUnixMs(row.__last_access_utc) ? { lastAccessedAt: chromiumTimeUsecToUnixMs(row.__last_access_utc) } : {}),
      }]
    })
    return { count: entries.length, entries }
  } catch (error) {
    warnings.push(warning({
      code: 'sqlite_read_failed',
      message: `Could not read Chromium cookies: ${errorMessage(error)}`,
      path: cookiePath,
      browser,
      surface: 'cookies',
    }))
    return undefined
  }
}

export function extractChromiumCookiesFromProfile(options: {
  profilePath: string
  secret: Buffer
  browser?: ExtractableBrowser
  warnings?: ProfileExtractorWarning[]
}): ExtractedCookieSet | undefined {
  return readChromiumCookies(
    options.profilePath,
    options.browser,
    options.secret,
    options.warnings ?? [],
  )
}

function readChromiumPasswordsFromStore(loginDataPath: string, secret: Buffer): ExtractedPasswordEntry[] {
  if (!sqliteTableExists(loginDataPath, 'logins')) return []
  const columns = sqliteTableColumns(loginDataPath, 'logins')
  const rows = querySqliteSnapshot(loginDataPath, `
    SELECT
      ${sqliteSelectedColumn(columns, ['origin_url'], '__origin_url')},
      ${sqliteSelectedColumn(columns, ['action_url'], '__action_url')},
      ${sqliteSelectedColumn(columns, ['signon_realm'], '__signon_realm')},
      ${sqliteSelectedColumn(columns, ['username_value'], '__username')},
      ${sqliteHexColumn(columns, ['password_value'], '__password_value_hex')},
      ${sqliteSelectedColumn(columns, ['blacklisted_by_user'], '__blacklisted_by_user')},
      ${sqliteSelectedColumn(columns, ['date_created'], '__date_created')},
      ${sqliteSelectedColumn(columns, ['date_last_used'], '__date_last_used')},
      ${sqliteSelectedColumn(columns, ['times_used'], '__times_used')}
    FROM logins
  `)

  return rows
    .filter((row) => Number(row.__blacklisted_by_user ?? 0) === 0)
    .flatMap((row): ExtractedPasswordEntry[] => {
      const origin = valueAsString(row.__origin_url) ?? valueAsString(row.__signon_realm)
      const username = typeof row.__username === 'string' ? row.__username : ''
      const password = decryptChromiumSecretString(row.__password_value_hex, secret)
      if (!origin || !origin.startsWith('http') || password.length === 0) return []
      return [{
        origin,
        username,
        password,
        ...(valueAsString(row.__action_url) ? { actionUrl: valueAsString(row.__action_url) ?? undefined } : {}),
        ...(valueAsString(row.__signon_realm) ? { signonRealm: valueAsString(row.__signon_realm) ?? undefined } : {}),
        ...(chromiumTimeUsecToUnixMs(row.__date_created) ? { createdAt: chromiumTimeUsecToUnixMs(row.__date_created) } : {}),
        ...(chromiumTimeUsecToUnixMs(row.__date_last_used) ? { lastUsedAt: chromiumTimeUsecToUnixMs(row.__date_last_used) } : {}),
        ...(valueAsNumber(row.__times_used) !== undefined ? { timesUsed: valueAsNumber(row.__times_used) } : {}),
      }]
    })
}

function readChromiumPasswords(
  profilePath: string,
  browser: ExtractableBrowser,
  secret: Buffer | null,
  warnings: ProfileExtractorWarning[],
): ExtractedPasswordSet | undefined {
  const loginDataPaths = chromiumPasswordDbPaths(profilePath)
  if (loginDataPaths.length === 0 || !secret) return undefined

  try {
    const seen = new Set<string>()
    const entries: ExtractedPasswordEntry[] = []
    for (const entry of loginDataPaths.flatMap((loginDataPath) => readChromiumPasswordsFromStore(loginDataPath, secret))) {
      const key = [entry.origin, entry.username].join('\0')
      if (seen.has(key)) continue
      seen.add(key)
      entries.push(entry)
    }
    return { count: entries.length, entries }
  } catch (error) {
    warnings.push(warning({
      code: 'sqlite_read_failed',
      message: `Could not read Chromium passwords: ${errorMessage(error)}`,
      path: loginDataPaths[0],
      browser,
      surface: 'passwords',
    }))
    return undefined
  }
}

function readChromiumCreditCards(
  profilePath: string,
  browser: ExtractableBrowser,
  secret: Buffer | null,
  warnings: ProfileExtractorWarning[],
): ExtractedCreditCardSet | undefined {
  const webDataPath = chromiumSourcePath(profilePath, 'webData')
  if (!webDataPath || !pathExists(webDataPath) || !secret) return undefined
  if (!sqliteTableExists(webDataPath, 'credit_cards')) return { count: 0, entries: [] }

  try {
    const columns = sqliteTableColumns(webDataPath, 'credit_cards')
    const rows = querySqliteSnapshot(webDataPath, `
      SELECT
        ${sqliteSelectedColumn(columns, ['guid'], '__guid')},
        ${sqliteSelectedColumn(columns, ['name_on_card'], '__name_on_card')},
        ${sqliteHexColumn(columns, ['card_number_encrypted'], '__card_number_hex')},
        ${sqliteSelectedColumn(columns, ['expiration_month'], '__expiration_month')},
        ${sqliteSelectedColumn(columns, ['expiration_year'], '__expiration_year')},
        ${sqliteSelectedColumn(columns, ['nickname'], '__nickname')},
        ${sqliteSelectedColumn(columns, ['billing_address_id'], '__billing_address_id')},
        ${sqliteSelectedColumn(columns, ['use_count'], '__use_count')},
        ${sqliteSelectedColumn(columns, ['use_date'], '__use_date')},
        ${sqliteSelectedColumn(columns, ['date_modified'], '__date_modified')}
      FROM credit_cards
    `)

    const entries = rows.flatMap((row): ExtractedCreditCardEntry[] => {
      const cardNumber = decryptChromiumSecretString(row.__card_number_hex, secret).replace(/\s+/g, '')
      if (cardNumber.length === 0) return []
      return [{
        cardNumber,
        ...(valueAsString(row.__guid) ? { guid: valueAsString(row.__guid) ?? undefined } : {}),
        ...(valueAsString(row.__name_on_card) ? { nameOnCard: valueAsString(row.__name_on_card) ?? undefined } : {}),
        ...(valueAsNumber(row.__expiration_month) !== undefined ? { expirationMonth: valueAsNumber(row.__expiration_month) } : {}),
        ...(valueAsNumber(row.__expiration_year) !== undefined ? { expirationYear: valueAsNumber(row.__expiration_year) } : {}),
        ...(valueAsString(row.__nickname) ? { nickname: valueAsString(row.__nickname) ?? undefined } : {}),
        ...(valueAsString(row.__billing_address_id) ? { billingAddressId: valueAsString(row.__billing_address_id) ?? undefined } : {}),
        ...(valueAsNumber(row.__use_count) !== undefined ? { useCount: valueAsNumber(row.__use_count) } : {}),
        ...(bestEffortBrowserTimestampToUnixMs(row.__use_date) ? { useDate: bestEffortBrowserTimestampToUnixMs(row.__use_date) } : {}),
        ...(bestEffortBrowserTimestampToUnixMs(row.__date_modified) ? { modifiedAt: bestEffortBrowserTimestampToUnixMs(row.__date_modified) } : {}),
      }]
    })
    return { count: entries.length, entries }
  } catch (error) {
    warnings.push(warning({
      code: 'sqlite_read_failed',
      message: `Could not read Chromium credit cards: ${errorMessage(error)}`,
      path: webDataPath,
      browser,
      surface: 'creditCards',
    }))
    return undefined
  }
}

function faviconBitmapFromRow(row: Record<string, unknown>): ExtractedFaviconBitmap {
  const imageHex = valueAsString(row.__image_hex)
  const imageData = imageHex ? Buffer.from(imageHex, 'hex') : null
  return {
    ...(valueAsNumber(row.__width) !== undefined ? { width: valueAsNumber(row.__width) } : {}),
    ...(valueAsNumber(row.__height) !== undefined ? { height: valueAsNumber(row.__height) } : {}),
    ...(bestEffortBrowserTimestampToUnixMs(row.__last_updated) ? { lastUpdated: bestEffortBrowserTimestampToUnixMs(row.__last_updated) } : {}),
    ...(bestEffortBrowserTimestampToUnixMs(row.__last_requested) ? { lastRequested: bestEffortBrowserTimestampToUnixMs(row.__last_requested) } : {}),
    ...(imageData ? { imageDataByteLength: imageData.byteLength, imageDataBase64: imageData.toString('base64') } : {}),
    ...(valueAsString(row.__mime_type) ? { mimeType: valueAsString(row.__mime_type) ?? undefined } : {}),
  }
}

function readChromiumFavicons(profilePath: string, warnings: ProfileExtractorWarning[]): ExtractedFaviconSet | undefined {
  const dbPath = chromiumSourcePath(profilePath, 'favicons')
  if (!dbPath || !pathExists(dbPath) || !sqliteTableExists(dbPath, 'favicons')) return undefined

  try {
    const entriesByKey = new Map<string, ExtractedFaviconEntry>()
    const rows = querySqliteSnapshot(dbPath, `
      SELECT
        m.page_url AS __page_url,
        f.url AS __icon_url,
        f.icon_type AS __icon_type,
        b.width AS __width,
        b.height AS __height,
        b.last_updated AS __last_updated,
        b.last_requested AS __last_requested,
        hex(b.image_data) AS __image_hex
      FROM favicons f
      LEFT JOIN icon_mapping m ON m.icon_id = f.id
      LEFT JOIN favicon_bitmaps b ON b.icon_id = f.id
      WHERE length(f.url) > 0
      ORDER BY m.page_url, f.url, b.width DESC, b.height DESC
    `)

    for (const row of rows) {
      const iconUrl = valueAsString(row.__icon_url)
      if (!iconUrl) continue
      const pageUrl = valueAsString(row.__page_url) ?? undefined
      const key = `${pageUrl ?? ''}\u0000${iconUrl}`
      let entry = entriesByKey.get(key)
      if (!entry) {
        entry = {
          ...(pageUrl ? { pageUrl } : {}),
          iconUrl,
          ...(valueAsNumber(row.__icon_type) !== undefined ? { iconType: valueAsNumber(row.__icon_type) } : {}),
          bitmaps: [],
        }
        entriesByKey.set(key, entry)
      }
      const bitmap = faviconBitmapFromRow(row)
      if (Object.keys(bitmap).length > 0) entry.bitmaps.push(bitmap)
    }

    const entries = [...entriesByKey.values()]
    return entries.length > 0 ? { count: entries.length, entries } : undefined
  } catch (error) {
    warnings.push(warning({
      code: 'sqlite_read_failed',
      message: `Could not read Chromium Favicons: ${errorMessage(error)}`,
      path: dbPath,
      surface: 'favicons',
    }))
    return undefined
  }
}

function directoryFootprint(path: string, depth = 0): { fileCount: number; byteSize: number } {
  const stat = safeLstat(path)
  if (!stat) return { fileCount: 0, byteSize: 0 }
  const byteSize = Number(stat.size)
  if (!stat.isDirectory()) return { fileCount: 1, byteSize }
  if (stat.isSymbolicLink() || depth > 8) return { fileCount: 0, byteSize }

  let fileCount = 0
  let totalByteSize = 0
  for (const child of safeReadDirectory(path)) {
    const childFootprint = directoryFootprint(join(path, child), depth + 1)
    fileCount += childFootprint.fileCount
    totalByteSize += childFootprint.byteSize
  }
  return { fileCount, byteSize: totalByteSize }
}

function originKeyFromStoragePath(path: string): string | undefined {
  const name = basename(path)
  const withoutKnownSuffix = name
    .replace(/\.indexeddb\.leveldb$/i, '')
    .replace(/\.leveldb$/i, '')
    .replace(/_[0-9]+$/i, '')
  return withoutKnownSuffix && withoutKnownSuffix !== name ? withoutKnownSuffix : (withoutKnownSuffix || undefined)
}

function storageEntry(type: ExtractedSiteStorageType, path: string, originKey?: string): ExtractedSiteStorageEntry {
  const footprint = directoryFootprint(path)
  return {
    type,
    path,
    ...(originKey ? { originKey } : {}),
    fileCount: footprint.fileCount,
    byteSize: footprint.byteSize,
  }
}

function collectStorageChildren(
  type: ExtractedSiteStorageType,
  rootPath: string,
  entries: ExtractedSiteStorageEntry[],
): void {
  for (const child of safeReadDirectory(rootPath)) {
    const childPath = join(rootPath, child)
    const stat = safeLstat(childPath)
    if (!stat?.isDirectory()) continue
    entries.push(storageEntry(type, childPath, originKeyFromStoragePath(childPath)))
  }
}

function readChromiumSiteStorage(profilePath: string): ExtractedSiteStorageInventory | undefined {
  const storageRoots: Array<{ type: ExtractedSiteStorageType; relativePath: string; includeChildren?: boolean }> = [
    { type: 'localStorage', relativePath: 'Local Storage', includeChildren: false },
    { type: 'indexedDB', relativePath: 'IndexedDB', includeChildren: true },
    { type: 'serviceWorker', relativePath: 'Service Worker', includeChildren: false },
    { type: 'sessionStorage', relativePath: 'Session Storage', includeChildren: false },
    { type: 'fileSystem', relativePath: 'File System', includeChildren: true },
    { type: 'sharedStorage', relativePath: 'SharedStorage', includeChildren: true },
    { type: 'storageFoundation', relativePath: 'Storage Foundation', includeChildren: true },
  ]

  const entries: ExtractedSiteStorageEntry[] = []
  for (const root of storageRoots) {
    const rootPath = join(profilePath, root.relativePath)
    if (!pathExists(rootPath)) continue
    entries.push(storageEntry(root.type, rootPath))
    if (root.includeChildren) collectStorageChildren(root.type, rootPath, entries)
  }

  const cacheStoragePath = join(profilePath, 'Service Worker', 'CacheStorage')
  if (pathExists(cacheStoragePath)) {
    entries.push(storageEntry('cacheStorage', cacheStoragePath))
    collectStorageChildren('cacheStorage', cacheStoragePath, entries)
  }

  return entries.length > 0 ? { count: entries.length, entries } : undefined
}

function chromiumAvailability(
  profilePath: string,
  tabsSnapshot?: ExtractedTabsSnapshot | null,
  source?: ExtractableBrowser,
): SurfaceAvailability[] {
  const warnings: ProfileExtractorWarning[] = []
  const historyPath = firstReadablePath(chromiumSourcePaths(profilePath, 'history'))
  const webDataPath = firstReadablePath(chromiumSourcePaths(profilePath, 'webData'))
  const preferencesPath = firstReadablePath(chromiumSourcePaths(profilePath, 'preferences'))
  const faviconsPath = firstReadablePath(chromiumSourcePaths(profilePath, 'favicons'))
  const bookmarkPaths = chromiumSourcePaths(profilePath, 'bookmarks')
  const hasDiaEncryptedTabsDb = source === 'dia' && pathReadable(join(profilePath, 'tabs.db'))
  const hasSessionTabGroups = Boolean(tabsSnapshot?.groups.length)
  const hasBookmarks = bookmarkPaths.some(pathReadable)
  return [
    { surface: 'tabs', available: Boolean(tabsSnapshot?.tabs.length) },
    {
      surface: 'tabGroups',
      available: hasSessionTabGroups || hasDiaEncryptedTabsDb,
      ...(!hasSessionTabGroups && hasDiaEncryptedTabsDb
        ? {
            requiresUserConsent: true,
            warning: 'Dia encrypted tab groups require the Dia Safe Storage Keychain item.',
          }
        : {}),
    },
    { surface: 'bookmarks', available: hasBookmarks },
    {
      surface: 'folders',
      available: hasBookmarks || hasSessionTabGroups || hasDiaEncryptedTabsDb,
      ...(!hasSessionTabGroups && hasDiaEncryptedTabsDb
        ? {
            requiresUserConsent: true,
            warning: 'Dia encrypted tab groups require the Dia Safe Storage Keychain item.',
          }
        : {}),
    },
    { surface: 'history', available: Boolean(historyPath) },
    {
      surface: 'downloadHistory',
      available: Boolean(
        historyPath &&
        pathReadable(historyPath) &&
        sqliteCount(historyPath, 'SELECT COUNT(*) AS count FROM downloads', warnings, 'downloadHistory') > 0,
      ),
    },
    {
      surface: 'cookies',
      available: chromiumCookiePath(profilePath) !== null,
      requiresUserConsent: true,
    },
    {
      surface: 'passwords',
      available: chromiumUsablePasswordCount(profilePath) > 0,
      requiresUserConsent: true,
    },
    {
      surface: 'creditCards',
      available: Boolean(webDataPath && safeSqliteTableCount(webDataPath, 'credit_cards') > 0),
      requiresUserConsent: true,
    },
    { surface: 'autofill', available: Boolean(chromiumAutofillSummary(profilePath)) },
    { surface: 'preferences', available: Boolean(preferencesPath) },
    { surface: 'favicons', available: Boolean(faviconsPath) },
    {
      surface: 'extensions',
      available: chromiumExtensionCount(profilePath) > 0,
    },
    {
      surface: 'siteStorage',
      available: ['Local Storage', 'IndexedDB', 'Service Worker', 'Session Storage'].some((name) => pathReadable(join(profilePath, name))),
    },
    {
      surface: 'diaPinnedTabs',
      available: pathReadable(join(profilePath, 'tabs.db')),
      requiresUserConsent: true,
      warning: 'Dia encrypted pinned tabs and tab groups require the Dia Safe Storage Keychain item.',
    },
    {
      surface: 'profiles',
      available: true,
    },
  ]
}

function supportedSurfaces(availability: readonly SurfaceAvailability[]): ProfileExtractorSurface[] {
  return availability.filter((entry) => entry.available).map((entry) => entry.surface)
}

function tokenId(high: bigint, low: bigint): string {
  return `chromium-${high.toString(16)}-${low.toString(16)}`
}

function readIdAndIndexPayload(payload: Buffer): { id: number; index: number } | null {
  if (payload.length < 8) return null
  return {
    id: payload.readInt32LE(0),
    index: payload.readInt32LE(4),
  }
}

function readSessionFileTimestamp(name: string): bigint | null {
  const match = /_(\d+)$/.exec(name)
  if (!match) return null
  try {
    return BigInt(match[1])
  } catch {
    return null
  }
}

function compareSessionFileNamesDescending(a: string, b: string): number {
  const aTimestamp = readSessionFileTimestamp(a)
  const bTimestamp = readSessionFileTimestamp(b)
  if (aTimestamp !== null && bTimestamp !== null && aTimestamp !== bTimestamp) {
    return aTimestamp > bTimestamp ? -1 : 1
  }
  if (aTimestamp !== null && bTimestamp === null) return -1
  if (aTimestamp === null && bTimestamp !== null) return 1
  return b.localeCompare(a, undefined, { numeric: true })
}

function chromiumSessionFileCandidateSets(profilePath: string): string[][] {
  const candidates: string[][] = []
  const sessionsDirectory = join(profilePath, 'Sessions')

  try {
    const files = readdirSync(sessionsDirectory, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
    const sessionFiles = files
      .filter((name) => name.startsWith('Session_'))
      .sort(compareSessionFileNamesDescending)
    for (const sessionFile of sessionFiles) {
      candidates.push([join(sessionsDirectory, sessionFile)])
    }
  } catch {
    // Old Chromium profiles may not have a Sessions directory.
  }

  for (const legacyName of ['Current', 'Last']) {
    const sessionPath = join(profilePath, `${legacyName} Session`)
    const tabsPath = join(profilePath, `${legacyName} Tabs`)
    if (pathExists(sessionPath)) {
      candidates.push([
        sessionPath,
        ...(pathExists(tabsPath) ? [tabsPath] : []),
      ])
    }
  }

  return candidates
}

function isImportableRestoredUrl(value: string): boolean {
  const url = value.trim()
  if (!url || url === 'about:blank' || url === 'about:srcdoc') return false

  try {
    const parsed = new URL(url)
    return ['http:', 'https:', 'file:'].includes(parsed.protocol)
  } catch {
    return false
  }
}

function parseUpdateTabNavigation(payload: Buffer): { tabId: number; navigation: ParsedNavigation } | null {
  const reader = new PickleReader(payload)
  const tabId = reader.readInt32()
  const index = reader.readInt32()
  const url = reader.readString()
  const title = reader.readString16()
  if (tabId === null || index === null || url === null) return null

  return {
    tabId,
    navigation: {
      index,
      url,
      ...(title ? { title } : {}),
    },
  }
}

function parseTabGroupPayload(payload: Buffer): { tabId: number; groupId?: string } | null {
  if (payload.length < 25) return null
  const tabId = payload.readInt32LE(0)
  const hasGroup = payload[24] !== 0
  if (!hasGroup) return { tabId }

  const high = payload.readBigUInt64LE(8)
  const low = payload.readBigUInt64LE(16)
  return {
    tabId,
    groupId: tokenId(high, low),
  }
}

function parseTabGroupMetadata(payload: Buffer): ParsedGroup | null {
  const reader = new PickleReader(payload)
  const high = reader.readUInt64()
  const low = reader.readUInt64()
  const name = reader.readString16()
  reader.readUInt32()
  const collapsed = reader.readBool()
  if (high === null || low === null) return null

  return {
    id: tokenId(high, low),
    ...(name ? { name } : {}),
    collapsed: collapsed ?? false,
  }
}

function parseTabSplitPayload(payload: Buffer): { tabId: number; splitId?: string } | null {
  if (payload.length < 24) return null
  const tabId = payload.readInt32LE(0)
  const high = payload.readBigUInt64LE(8)
  const low = payload.readBigUInt64LE(16)
  return {
    tabId,
    ...(high !== 0n || low !== 0n ? { splitId: tokenId(high, low) } : {}),
  }
}

function chromiumSplitAxisFromOrientation(value: string | null): 'horizontal' | 'vertical' {
  const orientation = value?.toLowerCase()
  // Chrome names the divider orientation: a vertical divider creates left/right panes.
  return orientation === 'horizontal' ? 'vertical' : 'horizontal'
}

function parseTabSplitMetadata(payload: Buffer): ParsedSplit | null {
  const reader = new PickleReader(payload)
  const high = reader.readUInt64()
  const low = reader.readUInt64()
  const ratio = reader.readDouble()
  const orientation = reader.readString()
  if (high === null || low === null) return null

  return {
    id: tokenId(high, low),
    axis: chromiumSplitAxisFromOrientation(orientation),
    ...(ratio !== null && ratio > 0 && ratio < 1 ? { ratio } : {}),
  }
}

function getParsedTab(tabs: Map<number, ParsedTab>, id: number): ParsedTab {
  const existing = tabs.get(id)
  if (existing) return existing
  const tab: ParsedTab = {
    id,
    navigations: new Map<number, ParsedNavigation>(),
  }
  tabs.set(id, tab)
  return tab
}

function getParsedWindow(windows: Map<number, ParsedWindow>, id: number): ParsedWindow {
  const existing = windows.get(id)
  if (existing) return existing
  const window: ParsedWindow = { id }
  windows.set(id, window)
  return window
}

function pruneTabNavigationPath(tab: ParsedTab, index: number, count: number): void {
  if (count <= 0) return
  for (const navigationIndex of tab.navigations.keys()) {
    if (navigationIndex >= index && navigationIndex < index + count) {
      tab.navigations.delete(navigationIndex)
    }
  }
}

function selectedNavigationForTab(tab: ParsedTab): ParsedNavigation | null {
  const navigations = [...tab.navigations.values()]
    .sort((a, b) => a.index - b.index)
    .filter((navigation) => isImportableRestoredUrl(navigation.url))
  if (navigations.length === 0) return null

  const selectedNavigationIndex = tab.selectedNavigationIndex
  if (selectedNavigationIndex !== undefined) {
    return navigations.find((navigation) => navigation.index >= selectedNavigationIndex)
      ?? navigations[navigations.length - 1]
      ?? null
  }

  return navigations[navigations.length - 1] ?? null
}

function sortTabsByVisualIndex(tabs: ParsedTab[]): ParsedTab[] {
  return [...tabs].sort((a, b) => {
    const aIndex = a.visualIndex ?? Number.MAX_SAFE_INTEGER
    const bIndex = b.visualIndex ?? Number.MAX_SAFE_INTEGER
    const delta = aIndex - bIndex
    return delta === 0 ? a.id - b.id : delta
  })
}

function selectedTabOffset(window: ParsedWindow, tabs: ParsedTab[]): number {
  if (tabs.length === 0) return -1
  const selectedIndex = window.selectedTabIndex
  if (selectedIndex === undefined) return 0
  const exactIndex = tabs.findIndex((tab) => tab.visualIndex === selectedIndex)
  if (exactIndex >= 0) return exactIndex
  if (selectedIndex >= 0 && selectedIndex < tabs.length) return selectedIndex
  return 0
}

function buildImportedTabsSnapshot(
  state: ParsedSessionState,
): ExtractedTabsSnapshot | null {
  const windows = [...state.windowsById.values()].sort((a, b) => a.id - b.id)
  const fallbackWindow = windows.length === 0 ? [{ id: 0 }] : windows
  const importedTabs: ExtractedTabsSnapshot['tabs'] = []
  const groupTabIndexes = new Map<string, number[]>()
  const splitTabIndexes = new Map<string, number[]>()
  let activeTabIndex: number | null = null

  for (const window of fallbackWindow) {
    const windowTabs = sortTabsByVisualIndex(
      [...state.tabsById.values()].filter((tab) => windows.length === 0 || tab.windowId === window.id),
    )
    const selectedOffset = selectedTabOffset(window, windowTabs)
    const firstImportedIndexForWindow = importedTabs.length
    const importedIndexesForWindow = new Map<number, number>()

    for (const tab of windowTabs) {
      const navigation = selectedNavigationForTab(tab)
      if (!navigation) continue

      const index = importedTabs.length
      importedTabs.push({
        url: navigation.url.trim(),
        ...(navigation.title ? { title: navigation.title } : {}),
        ...(tab.groupId ? { groupId: tab.groupId } : {}),
        ...(tab.pinned && !tab.groupId ? { pinned: true } : {}),
        windowId: String(window.id),
      })
      importedIndexesForWindow.set(tab.id, index)
      if (tab.groupId) {
        const indexes = groupTabIndexes.get(tab.groupId) ?? []
        indexes.push(index)
        groupTabIndexes.set(tab.groupId, indexes)
      }
      if (tab.splitId) {
        const indexes = splitTabIndexes.get(tab.splitId) ?? []
        indexes.push(index)
        splitTabIndexes.set(tab.splitId, indexes)
      }
    }

    if (activeTabIndex === null && (state.activeWindowId === null || state.activeWindowId === window.id)) {
      const selectedTab = selectedOffset >= 0 ? windowTabs[selectedOffset] : undefined
      activeTabIndex = selectedTab
        ? importedIndexesForWindow.get(selectedTab.id) ?? firstImportedIndexForWindow
        : firstImportedIndexForWindow
    }
  }

  if (importedTabs.length === 0) return null

  const now = Date.now()
  const groups = [...groupTabIndexes.entries()]
    .filter(([, tabIndexes]) => tabIndexes.length > 0)
    .map(([id, tabIndexes], index) => {
      const group = state.groupsById.get(id)
      return {
        id,
        name: group?.name || `Imported Group ${index + 1}`,
        collapsed: group?.collapsed ?? false,
        createdAt: now,
        tabIndexes,
      }
    })
  const splits = [...splitTabIndexes.entries()]
    .filter(([, tabIndexes]) => tabIndexes.length > 1)
    .map(([id, tabIndexes]) => {
      const split = state.splitsById.get(id)
      const ratio = split?.ratio
      const sizes = typeof ratio === 'number' && tabIndexes.length === 2
        ? [ratio, 1 - ratio]
        : undefined
      return {
        id,
        axis: split?.axis ?? 'horizontal',
        tabIndexes,
        ...(sizes ? { sizes } : {}),
        ...(activeTabIndex !== null && tabIndexes.includes(activeTabIndex) ? { activeTabIndex } : {}),
      }
    })

  return {
    version: 1,
    tabs: importedTabs,
    groups,
    ...(splits.length > 0 ? { splits } : {}),
    activeTabIndex: activeTabIndex !== null && activeTabIndex >= 0 && activeTabIndex < importedTabs.length
      ? activeTabIndex
      : 0,
  }
}

function createParsedSessionState(): ParsedSessionState {
  return {
    tabsById: new Map<number, ParsedTab>(),
    windowsById: new Map<number, ParsedWindow>(),
    groupsById: new Map<string, ParsedGroup>(),
    splitsById: new Map<string, ParsedSplit>(),
    activeWindowId: null,
    currentTabRestoreTabId: null,
  }
}

function parseChromiumSessionBufferIntoState(data: Buffer, state: ParsedSessionState): void {
  if (data.length < SESSION_HEADER_BYTES || data.subarray(0, 4).toString('ascii') !== SESSION_SIGNATURE) {
    return
  }

  let offset = SESSION_HEADER_BYTES

  while (offset + 2 <= data.length) {
    const commandSize = data.readUInt16LE(offset)
    offset += 2
    if (commandSize <= 0 || offset + commandSize > data.length) break

    const commandId = data[offset]
    const payload = data.subarray(offset + 1, offset + commandSize)
    offset += commandSize
    if (commandId === COMMAND_INITIAL_STATE_MARKER) continue

    switch (commandId) {
      case COMMAND_SET_TAB_WINDOW: {
        if (payload.length < 8) break
        const windowId = payload.readInt32LE(0)
        const tabId = payload.readInt32LE(4)
        getParsedTab(state.tabsById, tabId).windowId = windowId
        getParsedWindow(state.windowsById, windowId)
        break
      }
      case COMMAND_SET_TAB_INDEX_IN_WINDOW: {
        const parsed = readIdAndIndexPayload(payload)
        if (parsed) getParsedTab(state.tabsById, parsed.id).visualIndex = parsed.index
        break
      }
      case COMMAND_TAB_RESTORE_UPDATE_NAVIGATION: {
        const parsed = parseUpdateTabNavigation(payload)
        if (parsed) {
          const tab = getParsedTab(state.tabsById, parsed.tabId)
          tab.navigations.set(parsed.navigation.index, parsed.navigation)
          state.currentTabRestoreTabId = parsed.tabId
        }
        break
      }
      case COMMAND_UPDATE_TAB_NAVIGATION: {
        const parsed = parseUpdateTabNavigation(payload)
        if (parsed) {
          getParsedTab(state.tabsById, parsed.tabId).navigations.set(parsed.navigation.index, parsed.navigation)
        }
        break
      }
      case COMMAND_TAB_RESTORE_SELECTED_NAVIGATION_IN_TAB: {
        const parsed = readIdAndIndexPayload(payload)
        if (parsed) {
          getParsedTab(state.tabsById, parsed.id).selectedNavigationIndex = parsed.index
          state.currentTabRestoreTabId = parsed.id
        }
        break
      }
      case COMMAND_SET_SELECTED_NAVIGATION_INDEX: {
        const parsed = readIdAndIndexPayload(payload)
        if (parsed) getParsedTab(state.tabsById, parsed.id).selectedNavigationIndex = parsed.index
        break
      }
      case COMMAND_SET_SELECTED_TAB_IN_INDEX: {
        const parsed = readIdAndIndexPayload(payload)
        if (parsed) getParsedWindow(state.windowsById, parsed.id).selectedTabIndex = parsed.index
        break
      }
      case COMMAND_TAB_RESTORE_PINNED_STATE: {
        if (state.currentTabRestoreTabId !== null) {
          getParsedTab(state.tabsById, state.currentTabRestoreTabId).pinned = true
        }
        break
      }
      case COMMAND_SET_PINNED_STATE: {
        if (payload.length < 5) break
        getParsedTab(state.tabsById, payload.readInt32LE(0)).pinned = payload[4] !== 0
        break
      }
      case COMMAND_TAB_CLOSED: {
        if (payload.length >= 4) state.tabsById.delete(payload.readInt32LE(0))
        break
      }
      case COMMAND_WINDOW_CLOSED: {
        if (payload.length >= 4) state.windowsById.delete(payload.readInt32LE(0))
        break
      }
      case COMMAND_SET_ACTIVE_WINDOW: {
        if (payload.length >= 4) state.activeWindowId = payload.readInt32LE(0)
        break
      }
      case COMMAND_TAB_NAVIGATION_PATH_PRUNED: {
        if (payload.length < 12) break
        const tab = getParsedTab(state.tabsById, payload.readInt32LE(0))
        pruneTabNavigationPath(tab, payload.readInt32LE(4), payload.readInt32LE(8))
        break
      }
      case COMMAND_SET_TAB_GROUP: {
        const parsed = parseTabGroupPayload(payload)
        if (parsed) getParsedTab(state.tabsById, parsed.tabId).groupId = parsed.groupId
        break
      }
      case COMMAND_SET_TAB_GROUP_METADATA: {
        const parsed = parseTabGroupMetadata(payload)
        if (parsed) state.groupsById.set(parsed.id, parsed)
        break
      }
      case COMMAND_SET_TAB_SPLIT: {
        const parsed = parseTabSplitPayload(payload)
        if (parsed) {
          const tab = getParsedTab(state.tabsById, parsed.tabId)
          if (parsed.splitId) tab.splitId = parsed.splitId
          else delete tab.splitId
        }
        break
      }
      case COMMAND_SET_TAB_SPLIT_METADATA: {
        const parsed = parseTabSplitMetadata(payload)
        if (parsed) state.splitsById.set(parsed.id, parsed)
        break
      }
    }
  }
}

export function parseChromiumSessionBuffer(data: Buffer): ExtractedTabsSnapshot | null {
  const state = createParsedSessionState()
  parseChromiumSessionBufferIntoState(data, state)
  return buildImportedTabsSnapshot(state)
}

function parseChromiumSessionBuffers(buffers: readonly Buffer[]): ExtractedTabsSnapshot | null {
  const state = createParsedSessionState()
  for (const buffer of buffers) {
    parseChromiumSessionBufferIntoState(buffer, state)
  }
  return buildImportedTabsSnapshot(state)
}

export function readChromiumLastTabsSnapshot(profilePath: string): ExtractedTabsSnapshot | null {
  for (const candidates of chromiumSessionFileCandidateSets(profilePath)) {
    const buffers = candidates
      .map(safeReadFile)
      .filter((data): data is Buffer => data !== null)
    if (buffers.length === 0) continue
    const snapshot = parseChromiumSessionBuffers(buffers)
    if (snapshot?.tabs.length) return snapshot
  }
  return null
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
  tabs: ExtractedTabsSnapshot['tabs'],
  groups: Map<string, { name: string; tabIndexes: number[] }>,
  splits: NonNullable<ExtractedTabsSnapshot['splits']> = [],
): ExtractedTabsSnapshot {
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
  snapshot: ExtractedTabsSnapshot,
  sessionSnapshot: ExtractedTabsSnapshot | null,
): ExtractedTabsSnapshot {
  const activeSessionTab = sessionSnapshot?.tabs[sessionSnapshot.activeTabIndex ?? 0]
  if (!activeSessionTab) return snapshot

  const activeTabIndex = snapshot.tabs.findIndex((tab) => tab.url === activeSessionTab.url)
  return activeTabIndex >= 0
    ? { ...snapshot, activeTabIndex }
    : snapshot
}

function collectArcTabs(
  value: unknown,
  tabs: ExtractedTabsSnapshot['tabs'],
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
      const tabs: ExtractedTabsSnapshot['tabs'] = []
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

      const tabs: ExtractedTabsSnapshot['tabs'] = []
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
      for (const ref of arcSpaceContainerRefs(space)) {
        collectArcItemById(ref.id, state, null, ref.pinned)
      }
      workspaces.push({
        id,
        name,
        profileDirectoryName: arcWorkspaceProfileDirectoryName(space),
        snapshot: snapshotFromCollectedArcTabs(tabs, groups, state.splits),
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
    .filter((candidate) => pathExists(candidate))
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
  if (directoryName === 'Default') aliases.add('Profile 1')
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
  tabs: ExtractedTabsSnapshot['tabs'],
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

function diaPinnedTabsSnapshot(userDataPath: string, profileDirectoryName: string): ExtractedTabsSnapshot | null {
  const parsed = readJsonFile(join(dirname(userDataPath), 'StorableProfileContainers.json'))
  if (!isRecord(parsed)) return null

  const profileAliases = diaProfileIdAliases(profileDirectoryName)
  const tabs: ExtractedTabsSnapshot['tabs'] = []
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

function snapshotHasUrlOverlap(
  snapshot: ExtractedTabsSnapshot | null,
  pinnedSnapshot: ExtractedTabsSnapshot | null,
): boolean {
  if (!snapshot?.tabs.length || !pinnedSnapshot?.tabs.length) return false
  const urls = new Set(snapshot.tabs.map((tab) => tab.url.trim()).filter(Boolean))
  return pinnedSnapshot.tabs.some((tab) => urls.has(tab.url.trim()))
}

function diaPinnedTabsSnapshotForProfile(
  userDataPath: string,
  profileDirectoryName: string,
  sessionSnapshot: ExtractedTabsSnapshot | null,
): ExtractedTabsSnapshot | null {
  const flushedPinnedSnapshot = diaPinnedTabsSnapshot(userDataPath, profileDirectoryName)
  return snapshotHasUrlOverlap(sessionSnapshot, flushedPinnedSnapshot) ? flushedPinnedSnapshot : null
}

function mergePinnedTabsByUrl(
  snapshot: ExtractedTabsSnapshot,
  pinnedSnapshot: ExtractedTabsSnapshot | null,
): ExtractedTabsSnapshot {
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

function discoverChromiumProfiles(config: ChromiumBrowserConfig): ExtractedProfileCandidate[] {
  if (config.source === 'chrome') assertChromeImportPathsReadable(config.userDataPaths)
  const userDataPath = existingDirectory(config.userDataPaths)
  if (!userDataPath) return []

  if (config.source === 'chrome') {
    assertChromeImportPathsReadable(chromiumSourcePaths(userDataPath, 'localState'))
  }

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
  } catch (error) {
    if (isPermissionDeniedError(error)) throw error
    entries = []
  }
  for (const entry of entries) directoryNames.add(entry)

  const profiles: ExtractedProfileCandidate[] = []
  const sessionSnapshots = new Map<string, ExtractedTabsSnapshot | null>()
  const sortedDirectoryNames = [...directoryNames].sort((a, b) =>
    compareChromiumProfileDirectoryNames(a, b, lastUsedProfileDirectoryName)
  )
  const existingProfileDirectoryNames = sortedDirectoryNames.filter((directoryName) =>
    !isArcSystemProfile(config.source, directoryName) &&
    pathExists(join(userDataPath, directoryName)),
  )
  const fallbackArcDirectoryName = existingProfileDirectoryNames.includes('Default')
    ? 'Default'
    : existingProfileDirectoryNames[0]
  const emittedArcWorkspaceIds = new Set<string>()

  const sessionSnapshotForProfile = (profilePath: string): ExtractedTabsSnapshot | null => {
    if (!sessionSnapshots.has(profilePath)) {
      sessionSnapshots.set(profilePath, readChromiumLastTabsSnapshot(profilePath))
    }
    return sessionSnapshots.get(profilePath) ?? null
  }

  const pushProfile = (directoryName: string, workspace?: ArcWorkspaceSnapshot): boolean => {
    if (isArcSystemProfile(config.source, directoryName)) return false
    const profilePath = join(userDataPath, directoryName)
    if (!pathExists(profilePath)) return false
    if (config.source === 'chrome') {
      const categories: ChromiumSourceCategory[] = [
        'preferences', 'bookmarks', 'history', 'webData', 'favicons', 'cookies', 'passwords',
      ]
      assertChromeImportPathsReadable([
        profilePath,
        ...categories.flatMap((category) => chromiumSourcePaths(profilePath, category)),
        ...['Network', 'Sessions', 'Extensions', 'Local Storage', 'IndexedDB', 'Service Worker', 'Session Storage']
          .map((name) => join(profilePath, name)),
      ])
    }
    const metadata = profileInfo[directoryName]
    const profileName = chromiumProfileDisplayName(metadata, directoryName)
    if (isArcSystemProfile(config.source, profileName)) return false
    const profileDetail = chromiumProfileDetail(metadata, profileName)
    const rawSessionSnapshot = sessionSnapshotForProfile(profilePath)
    const diaPinnedSnapshot = config.source === 'dia'
      ? diaPinnedTabsSnapshotForProfile(userDataPath, directoryName, rawSessionSnapshot)
      : null
    const sessionSnapshot = config.source === 'dia'
      ? (
          rawSessionSnapshot || diaPinnedSnapshot
            ? mergePinnedTabsByUrl(
                rawSessionSnapshot ?? { version: 1, tabs: [], groups: [], activeTabIndex: null },
                diaPinnedSnapshot,
              )
            : null
        )
      : rawSessionSnapshot
    const pendingTabsSnapshot = workspace?.snapshot?.tabs.length
      ? snapshotWithLastSessionActiveTab(workspace.snapshot, sessionSnapshot)
      : sessionSnapshot ?? undefined
    const availability = chromiumAvailability(profilePath, pendingTabsSnapshot, config.source)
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
      ...(pendingTabsSnapshot ? { pendingTabsSnapshot } : {}),
      isWorkspaceProfile: Boolean(workspace),
      supportedSurfaces: supportedSurfaces(availability),
      availability,
      warnings: config.source === 'dia'
        ? [warning({
            code: 'dia_compatibility',
            message: 'Dia support uses Chromium-compatible profile detection and may need path updates as Dia evolves.',
            browser: 'dia',
          })]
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

function discoverSafariProfile(home: string, safariArchivePath?: string): ExtractedProfileCandidate[] {
  const safariConfig = browserSupportConfig('safari')
  const safariPath = join(home, ...(safariConfig.platformRoots[0] ?? ['Library', 'Safari']))
  const bookmarkPath = safariSourcePath(safariPath, 'bookmarks')
  const historyPath = safariSourcePath(safariPath, 'history')
  const lastSessionPath = safariSourcePath(safariPath, 'lastSession')
  const browserStatePath = safariSourcePath(safariPath, 'browserState')
  const cloudTabsPath = safariSourcePath(safariPath, 'cloudTabs')
  const cookiePaths = safariCookiePaths(home)
  const hasSafariArchive = Boolean(safariArchivePath && pathExists(safariArchivePath))
  if (!hasSafariArchive && !pathExists(safariPath) && !bookmarkPath && !historyPath && !cookiePaths.some(pathExists)) return []

  const availability: SurfaceAvailability[] = [
    { surface: 'profiles', available: true },
    { surface: 'tabs', available: Boolean(lastSessionPath || browserStatePath || cloudTabsPath) },
    { surface: 'tabGroups', available: Boolean(lastSessionPath || browserStatePath) },
    { surface: 'bookmarks', available: hasSafariArchive || Boolean(bookmarkPath) },
    { surface: 'folders', available: hasSafariArchive || Boolean(bookmarkPath) },
    { surface: 'history', available: hasSafariArchive || Boolean(historyPath) },
    { surface: 'cookies', available: cookiePaths.some(pathExists), requiresUserConsent: true },
    {
      surface: 'passwords',
      available: true,
      requiresUserConsent: true,
      warning: 'Safari passwords require a user-selected Safari export archive.',
    },
    {
      surface: 'creditCards',
      available: false,
      requiresUserConsent: true,
      warning: 'Safari credit cards are not included in the supported Safari export archive.',
    },
    {
      surface: 'preferences',
      available: pathExists(join(home, 'Library', 'Containers', 'com.apple.Safari', 'Data', 'Library', 'Preferences', 'com.apple.Safari.plist')) ||
        pathExists(join(home, 'Library', 'Preferences', 'com.apple.Safari.plist')),
    },
    { surface: 'liveTabs', available: true, requiresUserConsent: true, warning: 'Live Safari tabs use AppleScript automation and can prompt for macOS permission.' },
  ]

  return [{
    id: `safari:${safariPath}`,
    browser: 'safari',
    browserName: safariConfig.displayName,
    profileName: 'Default',
    profilePath: safariPath,
    supportedSurfaces: supportedSurfaces(availability),
    availability,
    warnings: [],
  }]
}

export function discoverBrowserProfiles(options: ExtractProfilesOptions = {}): BrowserDiscoveryResult {
  const home = options.homeDir ?? homedir()
  const requestedBrowsers = new Set(options.browsers ?? BROWSER_SUPPORT_CONFIGS.map((config) => config.source))
  const profiles: ExtractedProfileCandidate[] = []
  const warnings: ProfileExtractorWarning[] = []

  for (const config of chromiumConfigs(home).filter((entry) => requestedBrowsers.has(entry.source))) {
    try {
      profiles.push(...discoverChromiumProfiles(config))
    } catch (error) {
      // Chrome has one configured root. Preserve the attempted path on denial:
      // stat/exists may also be blocked, but the warning still needs this path
      // to classify the failure as recoverable browser-data access.
      const userDataPath = config.source === 'chrome' && isPermissionDeniedError(error)
        ? config.userDataPaths[0]
        : config.userDataPaths.find(pathExists)
      warnings.push(warning({
        code: 'discovery_failed',
        message: `Could not discover ${config.name} profiles: ${errorMessage(error)}`,
        ...(userDataPath ? { path: userDataPath } : {}),
        browser: config.source,
        surface: 'profiles',
      }))
    }
  }

  if (requestedBrowsers.has('safari')) {
    try {
      profiles.push(...discoverSafariProfile(home, options.safariArchivePath))
    } catch (error) {
      warnings.push(warning({
        code: 'discovery_failed',
        message: `Could not discover Safari profiles: ${errorMessage(error)}`,
        browser: 'safari',
        surface: 'profiles',
      }))
    }
  }

  const sortedProfiles = profiles.sort((a, b) => {
    const sourceDelta = browserSortIndex(a.browser) - browserSortIndex(b.browser)
    if (sourceDelta !== 0) return sourceDelta
    if (a.browser === 'arc' && b.browser === 'arc' && (a.isWorkspaceProfile || b.isWorkspaceProfile)) return 0
    if (a.browser !== b.browser) return 0
    if (a.profileName === 'Default') return -1
    if (b.profileName === 'Default') return 1
    return `${a.browserName}:${a.profileName}`.localeCompare(`${b.browserName}:${b.profileName}`, undefined, { numeric: true })
  })

  return {
    profiles: sortedProfiles,
    warnings,
  }
}

function chromiumBookmarkNode(value: unknown, source: string): ExtractedBookmarkNode | null {
  if (!isRecord(value)) return null
  const type = valueAsString(value.type)
  const title = valueAsString(value.name) ?? valueAsString(value.title) ?? ''
  const id = valueAsString(value.id) ?? undefined
  const dateAdded = valueAsString(value.date_added) ?? valueAsString(value.dateAdded) ?? undefined

  if (type === 'url') {
    const url = valueAsString(value.url)
    if (!url) return null
    return {
      type: 'bookmark',
      ...(id ? { id } : {}),
      title: title || url,
      url,
      source,
      ...(dateAdded ? { dateAdded } : {}),
    }
  }

  const children = Array.isArray(value.children)
    ? value.children.map((entry) => chromiumBookmarkNode(entry, source)).filter((entry): entry is ExtractedBookmarkNode => entry !== null)
    : []
  if (!title && children.length === 0) return null
  return {
    type: 'folder',
    ...(id ? { id } : {}),
    title: title || 'Folder',
    source,
    children,
    ...(dateAdded ? { dateAdded } : {}),
  }
}

function readChromiumBookmarks(profilePath: string, warnings: ProfileExtractorWarning[]): ExtractedBookmarkNode[] {
  const bookmarkPath = chromiumSourcePath(profilePath, 'bookmarks')
  if (!bookmarkPath) return []

  const parsed = readJsonObject(bookmarkPath, warnings, 'bookmarks')
  if (!parsed) return []
  const roots = isRecord(parsed.roots) ? parsed.roots : {}
  const rootOrder = ['bookmark_bar', 'other', 'synced']
  const nodes: ExtractedBookmarkNode[] = []
  for (const key of rootOrder) {
    const node = chromiumBookmarkNode(roots[key], key)
    if (node) nodes.push(node)
  }
  for (const [key, value] of Object.entries(roots)) {
    if (rootOrder.includes(key)) continue
    const node = chromiumBookmarkNode(value, key)
    if (node) nodes.push(node)
  }
  return nodes
}

function foldersFromBookmarks(nodes: readonly ExtractedBookmarkNode[]): ExtractedBookmarkFolder[] {
  const folders: ExtractedBookmarkFolder[] = []
  for (const node of nodes) {
    if (node.type !== 'folder') continue
    folders.push(node)
    folders.push(...foldersFromBookmarks(node.children))
  }
  return folders
}

function foldersFromTabsSnapshot(snapshot: ExtractedTabsSnapshot | null): ExtractedBookmarkFolder[] {
  if (!snapshot?.groups.length) return []
  return snapshot.groups.map((group) => ({
    type: 'folder',
    id: group.id,
    title: group.name,
    source: 'tabGroups',
    children: group.tabIndexes.flatMap((index) => {
      const tab = snapshot.tabs[index]
      if (!tab) return []
      return [{
        type: 'bookmark' as const,
        title: tab.title ?? tab.url,
        url: tab.url,
        source: 'tabGroups',
      }]
    }),
  }))
}

function chromeAppName(browser: ExtractableBrowser): string | null {
  switch (browser) {
    case 'chrome':
      return 'Google Chrome'
    case 'arc':
      return 'Arc'
    case 'dia':
      return 'Dia'
    case 'safari':
      return 'Safari'
  }
}

function osascript(script: string, timeoutMs: number): string {
  return execFileSync('/usr/bin/osascript', ['-e', script], {
    encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024,
    timeout: timeoutMs,
  })
}

function parseLiveRows(output: string): ExtractedLiveWindow[] {
  const windowsById = new Map<string, ExtractedLiveWindow>()
  for (const row of output.split('\u001e')) {
    const [windowIndex, tabIndexRaw, activeIndexRaw, rawUrl, rawTitle, rawId, rawPinned] = row.split('\u001f')
    const windowId = valueAsString(windowIndex)
    const url = valueAsString(rawUrl)
    if (!windowId || !url) continue
    const tabIndex = Number(tabIndexRaw)
    const activeIndex = Number(activeIndexRaw)
    const title = valueAsString(rawTitle)
    const sourceId = valueAsString(rawId)
    const tab: ExtractedTab = {
      url,
      ...(title ? { title } : {}),
      ...(sourceId ? { sourceId } : {}),
      windowId,
      ...(rawPinned === 'true' ? { pinned: true } : {}),
      ...(Number.isFinite(tabIndex) && Number.isFinite(activeIndex) && tabIndex === activeIndex ? { active: true } : {}),
    }
    const window = windowsById.get(windowId) ?? {
      id: windowId,
      activeTabIndex: Number.isFinite(activeIndex) ? Math.max(0, activeIndex - 1) : null,
      tabs: [],
    }
    window.tabs.push(tab)
    windowsById.set(windowId, window)
  }
  return [...windowsById.values()]
}

function readLiveTabs(browser: ExtractableBrowser, timeoutMs: number, warnings: ProfileExtractorWarning[]): ExtractedLiveWindow[] {
  const appName = chromeAppName(browser)
  if (!appName) return []
  try {
    execFileSync('/usr/bin/pgrep', ['-x', appName], { stdio: 'ignore', timeout: 1_000 })
  } catch {
    return []
  }

  const script = browser === 'safari'
    ? `
set fieldDelimiter to ASCII character 31
set rowDelimiter to ASCII character 30
set output to ""
tell application "Safari"
  repeat with wIndex from 1 to count of windows
    set selectedIndex to 1
    try
      set selectedIndex to index of current tab of window wIndex
    end try
    repeat with tIndex from 1 to count of tabs of window wIndex
      set t to tab tIndex of window wIndex
      set urlValue to ""
      set titleValue to ""
      try
        set urlValue to URL of t as text
      end try
      if urlValue is "" then
        -- Skip internal Safari tabs that do not currently expose a web URL.
      else
      try
        set titleValue to name of t as text
      end try
      set output to output & wIndex & fieldDelimiter & tIndex & fieldDelimiter & selectedIndex & fieldDelimiter & urlValue & fieldDelimiter & titleValue & fieldDelimiter & "" & fieldDelimiter & "false" & rowDelimiter
      end if
    end repeat
  end repeat
end tell
return output
`
    : browser === 'dia'
      ? `
set fieldDelimiter to ASCII character 31
set rowDelimiter to ASCII character 30
set output to ""
tell application "Dia"
  repeat with wIndex from 1 to count of windows
    set selectedIndex to 1
    set activeTabId to ""
    try
      set activeTabId to id of active tab of window wIndex as text
    end try
    repeat with tIndex from 1 to count of tabs of window wIndex
      set urlValue to ""
      set titleValue to ""
      try
        set urlValue to URL of tab tIndex of window wIndex as text
      end try
      if urlValue is "" then
        -- Skip internal Dia tabs that do not currently expose a web URL.
      else
      set pinnedValue to "false"
      try
        if (isPinned of tab tIndex of window wIndex) then set pinnedValue to "true"
      end try
      set tabIdValue to ""
      try
        set tabIdValue to id of tab tIndex of window wIndex as text
      end try
      try
        set titleValue to title of tab tIndex of window wIndex as text
      end try
      if tabIdValue is not "" and tabIdValue is activeTabId then set selectedIndex to tIndex
      set output to output & wIndex & fieldDelimiter & tIndex & fieldDelimiter & selectedIndex & fieldDelimiter & urlValue & fieldDelimiter & titleValue & fieldDelimiter & tabIdValue & fieldDelimiter & pinnedValue & rowDelimiter
      end if
    end repeat
  end repeat
end tell
return output
`
      : browser === 'arc'
        ? `
set fieldDelimiter to ASCII character 31
set rowDelimiter to ASCII character 30
set output to ""
tell application "Arc"
  repeat with wIndex from 1 to count of windows
    set selectedIndex to 1
    set activeTabId to ""
    try
      set activeTabId to id of active tab of window wIndex as text
    end try
    repeat with tIndex from 1 to count of tabs of window wIndex
      set t to tab tIndex of window wIndex
      set urlValue to ""
      set titleValue to ""
      try
        set urlValue to URL of t as text
      end try
      if urlValue is "" then
        -- Skip internal Arc tabs that do not currently expose a web URL.
      else
      set pinnedValue to "false"
      set tabIdValue to ""
      try
        set tabIdValue to id of t as text
      end try
      try
        set locationValue to location of t as text
        if locationValue is "pinned" or locationValue is "topApp" then set pinnedValue to "true"
      end try
      try
        set titleValue to title of t as text
      end try
      if tabIdValue is not "" and tabIdValue is activeTabId then set selectedIndex to tIndex
      set output to output & wIndex & fieldDelimiter & tIndex & fieldDelimiter & selectedIndex & fieldDelimiter & urlValue & fieldDelimiter & titleValue & fieldDelimiter & tabIdValue & fieldDelimiter & pinnedValue & rowDelimiter
      end if
    end repeat
  end repeat
end tell
return output
`
        : `
set fieldDelimiter to ASCII character 31
set rowDelimiter to ASCII character 30
set output to ""
tell application "Google Chrome"
  repeat with wIndex from 1 to count of windows
    set selectedIndex to 1
    try
      set selectedIndex to active tab index of window wIndex
    end try
    repeat with tIndex from 1 to count of tabs of window wIndex
      set t to tab tIndex of window wIndex
      set urlValue to ""
      set titleValue to ""
      try
        set urlValue to URL of t as text
      end try
      if urlValue is "" then
        -- Skip internal Chrome tabs that do not currently expose a web URL.
      else
      set tabIdValue to ""
      try
        set tabIdValue to id of t as text
      end try
      try
        set titleValue to title of t as text
      end try
      set output to output & wIndex & fieldDelimiter & tIndex & fieldDelimiter & selectedIndex & fieldDelimiter & urlValue & fieldDelimiter & titleValue & fieldDelimiter & tabIdValue & fieldDelimiter & "false" & rowDelimiter
      end if
    end repeat
  end repeat
end tell
return output
`

  try {
    return parseLiveRows(osascript(script, timeoutMs))
  } catch (error) {
    warnings.push(warning({
      code: 'live_tabs_failed',
      message: `Could not read live tabs from ${appName}: ${errorMessage(error)}`,
      browser,
      surface: 'liveTabs',
    }))
    return []
  }
}

function readCachedLiveTabs(
  browser: ExtractableBrowser,
  timeoutMs: number,
  warnings: ProfileExtractorWarning[],
  options: InternalExtractOptions,
): ExtractedLiveWindow[] {
  const cache = options.liveTabsCache
  const warningCache = options.liveTabsWarningCache
  if (!cache || !warningCache) return readLiveTabs(browser, timeoutMs, warnings)

  const cached = cache.get(browser)
  if (cached) return cached

  const liveWarnings: ProfileExtractorWarning[] = []
  const liveWindows = readLiveTabs(browser, timeoutMs, liveWarnings)
  cache.set(browser, liveWindows)
  warningCache.set(browser, liveWarnings)
  warnings.push(...liveWarnings)
  return liveWindows
}

function keychainServiceCandidates(source: ExtractableBrowser): string[] {
  switch (source) {
    case 'chrome':
      return ['Chrome']
    case 'arc':
      return ['Arc']
    case 'dia':
      return ['Dia', 'Dia Browser', 'The Browser Company Dia']
    case 'safari':
      return []
  }
}

const chromiumSafeStoragePasswordCache = new Map<ExtractableBrowser, string>()

function getChromiumSafeStoragePasswordSync(source: ExtractableBrowser): string {
  const cached = chromiumSafeStoragePasswordCache.get(source)
  if (cached) return cached

  const errors: unknown[] = []
  for (const serviceName of keychainServiceCandidates(source)) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const value = execFileSync('security', [
          'find-generic-password',
          '-s',
          `${serviceName} Safe Storage`,
          '-w',
        ], {
          encoding: 'utf8',
          maxBuffer: 1024 * 1024,
          stdio: ['ignore', 'pipe', 'ignore'],
          timeout: DEFAULT_KEYCHAIN_TIMEOUT_MS,
        }).trim()
        if (value) {
          chromiumSafeStoragePasswordCache.set(source, value)
          return value
        }
      } catch (error) {
        errors.push(error)
        if (!errorMessage(error).toLowerCase().includes('etimedout')) break
      }
    }
  }

  const detail = errors.find(Boolean)
  throw new Error(`Could not retrieve ${source} Safe Storage password from Keychain. ${detail ? errorMessage(detail) : ''}`.trim())
}

function deriveChromiumMacSecret(safeStoragePassword: string): Buffer {
  return pbkdf2Sync(Buffer.from(safeStoragePassword), Buffer.from('saltysalt'), 1003, 16, 'sha1')
}

function encryptedChromiumValueToBuffer(value: unknown): Buffer {
  if (Buffer.isBuffer(value)) return value
  if (value instanceof Uint8Array) return Buffer.from(value)
  if (typeof value === 'string' && /^[0-9a-f]+$/i.test(value) && value.length % 2 === 0) {
    return Buffer.from(value, 'hex')
  }
  return Buffer.from([])
}

function decryptChromiumValueBuffer(value: unknown, secret: Buffer): Buffer | null {
  const encrypted = encryptedChromiumValueToBuffer(value)
  if (encrypted.length === 0) return null
  const version = encrypted.subarray(0, 3).toString('utf8')
  if (version !== 'v10' && version !== 'v11' && version !== 'v20') {
    return encrypted
  }

  try {
    const decipher = createDecipheriv('aes-128-cbc', secret, Buffer.alloc(16, 0x20))
    let decrypted = Buffer.concat([
      decipher.update(encrypted.subarray(3)),
      decipher.final(),
    ])
    if (version === 'v20' && decrypted.length > 32) {
      decrypted = decrypted.subarray(32)
    }
    return decrypted
  } catch {
    return null
  }
}

function stripChromiumCookieHostDigest(decrypted: Buffer, hostKey: string): Buffer {
  if (!hostKey || decrypted.length < 32) return decrypted
  const digest = createHash('sha256').update(hostKey).digest()
  return decrypted.subarray(0, 32).equals(digest) ? decrypted.subarray(32) : decrypted
}

function decryptChromiumSecretString(value: unknown, secret: Buffer): string {
  return decryptChromiumValueBuffer(value, secret)?.toString('utf8') ?? ''
}

function decryptChromiumCookieString(value: unknown, secret: Buffer, hostKey: string): string {
  const decrypted = decryptChromiumValueBuffer(value, secret)
  return decrypted ? stripChromiumCookieHostDigest(decrypted, hostKey).toString('utf8') : ''
}

function chromiumSecretForSelectedExtraction(
  browser: ExtractableBrowser,
  warnings: ProfileExtractorWarning[],
  surface: ProfileExtractorSurface,
  allowKeychainAccess?: boolean,
): Buffer | null {
  if (!allowKeychainAccess) {
    warnings.push(warning({
      code: 'keychain_access_not_requested',
      message: `${surface} extraction requires ${browser} Safe Storage Keychain access; pass allowKeychainAccess to read it.`,
      browser,
      surface,
      permission: 'keychain',
      requiresUserConsent: true,
    }))
    return null
  }

  try {
    return deriveChromiumMacSecret(getChromiumSafeStoragePasswordSync(browser))
  } catch (error) {
    warnings.push(warning({
      code: 'macos_keychain_access_required',
      message: `Could not retrieve ${browser} Safe Storage password from Keychain: ${errorMessage(error)}`,
      browser,
      surface,
      permission: 'keychain',
      requiresUserConsent: true,
    }))
    return null
  }
}

function existingDiaGrdbPath(): string | null {
  return DIA_GRDB_CANDIDATES.find((candidate) => pathExists(candidate)) ?? null
}

function pythonCandidateExists(candidate: string): boolean {
  return !candidate.startsWith('/') || pathExists(candidate)
}

function deriveDiaDatabaseKey(databaseIdentifier: string): Buffer | null {
  const safeStoragePassword = getChromiumSafeStoragePasswordSync('dia')
  const rootKey = deriveChromiumMacSecret(safeStoragePassword)
  const identifier = Buffer.from(databaseIdentifier, 'utf8')
  const salt = createHmac('sha256', DIA_DATABASE_SALT_KEY).update(identifier).digest()
  const pseudoRandomKey = createHmac('sha256', salt).update(rootKey).digest()
  return createHmac('sha256', pseudoRandomKey)
    .update(Buffer.concat([identifier, Buffer.from([1])]))
    .digest()
    .subarray(0, 32)
}

const DIA_SQLCIPHER_QUERY_SCRIPT = String.raw`
import ctypes
import json
import sys

payload = json.loads(sys.stdin.read())
lib = ctypes.CDLL(payload["libraryPath"])

sqlite3_p = ctypes.c_void_p
callback_t = ctypes.CFUNCTYPE(
    ctypes.c_int,
    ctypes.c_void_p,
    ctypes.c_int,
    ctypes.POINTER(ctypes.c_char_p),
    ctypes.POINTER(ctypes.c_char_p),
)

lib.sqlite3_open.argtypes = [ctypes.c_char_p, ctypes.POINTER(sqlite3_p)]
lib.sqlite3_open.restype = ctypes.c_int
lib.sqlite3_close.argtypes = [sqlite3_p]
lib.sqlite3_close.restype = ctypes.c_int
lib.sqlite3_key.argtypes = [sqlite3_p, ctypes.c_void_p, ctypes.c_int]
lib.sqlite3_key.restype = ctypes.c_int
lib.sqlite3_exec.argtypes = [
    sqlite3_p,
    ctypes.c_char_p,
    callback_t,
    ctypes.c_void_p,
    ctypes.POINTER(ctypes.c_char_p),
]
lib.sqlite3_exec.restype = ctypes.c_int

db = sqlite3_p()
rc = lib.sqlite3_open(payload["dbPath"].encode(), ctypes.byref(db))
if rc != 0:
    raise RuntimeError("sqlite_open_failed")

rows = []

def collect_row(_ctx, count, values, columns):
    row = {}
    for index in range(count):
        column = columns[index].decode() if columns[index] else ("column_%d" % index)
        row[column] = values[index].decode(errors="replace") if values[index] else None
    rows.append(row)
    return 0

try:
    key_spec = ("x'%s'" % payload["keyHex"]).encode()
    rc = lib.sqlite3_key(db, ctypes.c_char_p(key_spec), len(key_spec))
    if rc != 0:
        raise RuntimeError("sqlite_key_failed")

    callback = callback_t(collect_row)
    error = ctypes.c_char_p()
    rc = lib.sqlite3_exec(db, payload["sql"].encode(), callback, None, ctypes.byref(error))
    if rc != 0:
        message = error.value.decode(errors="replace") if error.value else "sqlite_exec_failed"
        raise RuntimeError(message)
finally:
    lib.sqlite3_close(db)

sys.stdout.write(json.dumps(rows))
`

const DIA_PINNED_TABS_SQL = `
  SELECT
    container.kind AS container_kind,
    tab_node."order" AS tab_order,
    tabs.id AS tab_id,
    web_contents.url AS url,
    web_contents.title AS title
  FROM nodes container
  JOIN nodes tab_node
    ON tab_node.parent_id = container.id
    AND tab_node.kind = 'tab'
    AND tab_node.deleted_at IS NULL
  JOIN tabs
    ON tabs.node_id = tab_node.id
  LEFT JOIN nodes content_pane_node
    ON content_pane_node.parent_id = tab_node.id
    AND content_pane_node.kind = 'content_pane'
    AND content_pane_node.deleted_at IS NULL
  LEFT JOIN content_panes
    ON content_panes.node_id = content_pane_node.id
  LEFT JOIN web_contents
    ON web_contents.content_pane_id = content_panes.id
  WHERE container.parent_id IS NULL
    AND container.deleted_at IS NULL
    AND container.kind IN ('favorites', 'pinned_container')
    AND length(web_contents.url) > 0
  ORDER BY
    CASE container.kind WHEN 'favorites' THEN 0 ELSE 1 END,
    container.id,
    tab_node."order",
    web_contents.id
`

const DIA_GROUP_TABS_SQL = `
  SELECT
    tab_groups.id AS group_id,
    tab_groups.title AS group_title,
    tab_groups.creation_date AS group_creation_date,
    group_node.id AS group_node_id,
    group_node."order" AS group_order,
    tab_node."order" AS tab_order,
    tabs.id AS tab_id,
    web_contents.url AS url,
    web_contents.title AS title
  FROM tab_groups
  JOIN nodes group_node
    ON group_node.id = tab_groups.node_id
    AND group_node.kind = 'group'
    AND group_node.deleted_at IS NULL
  JOIN nodes window_node
    ON window_node.id = group_node.parent_id
    AND window_node.kind = 'window'
    AND window_node.deleted_at IS NULL
  JOIN nodes tab_node
    ON tab_node.parent_id = group_node.id
    AND tab_node.kind = 'tab'
    AND tab_node.deleted_at IS NULL
  JOIN tabs
    ON tabs.node_id = tab_node.id
  LEFT JOIN nodes content_pane_node
    ON content_pane_node.parent_id = tab_node.id
    AND content_pane_node.kind = 'content_pane'
    AND content_pane_node.deleted_at IS NULL
  LEFT JOIN content_panes
    ON content_panes.node_id = content_pane_node.id
  LEFT JOIN web_contents
    ON web_contents.content_pane_id = content_panes.id
  WHERE length(web_contents.url) > 0
  ORDER BY
    window_node."order",
    group_node."order",
    tab_node."order",
    web_contents.id
`

function diaEncryptedGroupId(value: string): string {
  const normalized = value.replace(/[^A-Za-z0-9_.:-]+/g, '-').replace(/^-+|-+$/g, '')
  return `dia-${normalized || 'group'}`
}

function diaDateToUnixMs(value: unknown): number | null {
  const text = valueAsString(value)
  if (!text) return null
  const normalized = text.includes('T') ? text : text.replace(' ', 'T')
  const withZone = /(?:Z|[+-]\d\d:?\d\d)$/.test(normalized) ? normalized : `${normalized}Z`
  const parsed = Date.parse(withZone)
  return Number.isFinite(parsed) ? parsed : null
}

function queryDiaSqlcipherSnapshotRows(
  dbPath: string,
  databaseIdentifier: string,
  sql: string,
): Array<Record<string, unknown>> {
  const grdbPath = existingDiaGrdbPath()
  if (!grdbPath) throw new Error('Dia GRDB.framework was not found.')
  const databaseKey = deriveDiaDatabaseKey(databaseIdentifier)
  if (!databaseKey) return []

  const snapshot = copySqliteSnapshot(dbPath)
  try {
    const input = JSON.stringify({
      dbPath: snapshot.path,
      keyHex: databaseKey.toString('hex'),
      libraryPath: grdbPath,
      sql,
    })

    let lastError: unknown = null
    for (const pythonPath of PYTHON_CANDIDATES) {
      if (!pythonCandidateExists(pythonPath)) continue
      try {
        const output = execFileSync(pythonPath, ['-c', DIA_SQLCIPHER_QUERY_SCRIPT], {
          input,
          encoding: 'utf8',
          maxBuffer: 64 * 1024 * 1024,
          timeout: 10_000,
        }).trim()
        return output ? JSON.parse(output) as Array<Record<string, unknown>> : []
      } catch (error) {
        lastError = error
      }
    }
    throw new Error(lastError ? errorMessage(lastError) : 'No usable Python interpreter was found.')
  } finally {
    snapshot.cleanup()
  }
}

function readDiaEncryptedPinnedTabsSnapshot(
  userDataPath: string,
  profileDirectoryName: string,
): ExtractedTabsSnapshot | null {
  const tabsDbPath = join(userDataPath, profileDirectoryName, 'tabs.db')
  if (!pathExists(tabsDbPath)) return null
  const databaseIdentifier = `profile/${profileDirectoryName}/tabs`

  let pinnedRows: Array<Record<string, unknown>> = []
  let groupRows: Array<Record<string, unknown>> = []
  let readError: unknown = null

  try {
    pinnedRows = queryDiaSqlcipherSnapshotRows(tabsDbPath, databaseIdentifier, DIA_PINNED_TABS_SQL)
  } catch (error) {
    readError = error
  }

  try {
    groupRows = queryDiaSqlcipherSnapshotRows(tabsDbPath, databaseIdentifier, DIA_GROUP_TABS_SQL)
  } catch (error) {
    readError ??= error
  }

  if (readError && pinnedRows.length === 0 && groupRows.length === 0) throw readError

  const seenUrls = new Set<string>()
  const tabs: ExtractedTabsSnapshot['tabs'] = []

  for (const row of pinnedRows) {
    const url = valueAsString(row.url)
    if (!url || !isImportableRestoredUrl(url) || seenUrls.has(url)) continue
    seenUrls.add(url)
    const title = valueAsString(row.title)
    const sourceId = valueAsString(row.tab_id)
    tabs.push({
      url,
      ...(title ? { title } : {}),
      ...(sourceId ? { sourceId } : {}),
      pinned: true,
    })
  }

  const groupsById = new Map<string, { name: string; createdAt: number; tabIndexes: number[] }>()
  const seenGroupTabs = new Set<string>()

  for (const row of groupRows) {
    const rawGroupId = valueAsString(row.group_id) ?? valueAsString(row.group_node_id)
    const url = valueAsString(row.url)
    if (!rawGroupId || !url || !isImportableRestoredUrl(url)) continue

    const groupId = diaEncryptedGroupId(rawGroupId)
    const sourceId = valueAsString(row.tab_id)
    const tabKey = `${groupId}\0${sourceId ?? valueAsString(row.tab_order) ?? url}`
    if (seenGroupTabs.has(tabKey)) continue
    seenGroupTabs.add(tabKey)

    const existingGroup = groupsById.get(groupId)
    const group = existingGroup ?? {
      name: valueAsString(row.group_title) ?? `Dia Group ${groupsById.size + 1}`,
      createdAt: diaDateToUnixMs(row.group_creation_date) ?? Date.now(),
      tabIndexes: [],
    }
    if (!existingGroup) groupsById.set(groupId, group)

    const title = valueAsString(row.title)
    const tabIndex = tabs.length
    tabs.push({
      url,
      ...(title ? { title } : {}),
      ...(sourceId ? { sourceId } : {}),
      groupId,
    })
    group.tabIndexes.push(tabIndex)
  }

  const groups = [...groupsById.entries()].map(([id, group]) => ({
    id,
    name: group.name,
    collapsed: false,
    createdAt: group.createdAt,
    tabIndexes: group.tabIndexes,
  }))

  return tabs.length > 0 || groups.length > 0
    ? {
        version: 1,
        tabs,
        groups,
        activeTabIndex: null,
      }
    : null
}

function safariBookmarkNode(value: unknown): ExtractedBookmarkNode | null {
  if (!isRecord(value)) return null
  const type = valueAsString(value.WebBookmarkType) ?? valueAsString(value.type)
  const title = valueAsString(value.Title)
    ?? valueAsString(value.title)
    ?? valueAsString(recordValue(value, 'URIDictionary')?.title)
    ?? ''

  if (type === 'WebBookmarkTypeLeaf' || value.URLString || value.url) {
    const url = valueAsString(value.URLString) ?? valueAsString(value.url)
    if (!url) return null
    return {
      type: 'bookmark',
      title: title || url,
      url,
      source: 'safari-bookmarks',
    }
  }

  const children = Array.isArray(value.Children)
    ? value.Children.map(safariBookmarkNode).filter((entry): entry is ExtractedBookmarkNode => entry !== null)
    : []
  if (children.length === 0 && !title) return null
  return {
    type: 'folder',
    title: title || 'Folder',
    source: 'safari-bookmarks',
    children,
  }
}

function readSafariBookmarks(profilePath: string, warnings: ProfileExtractorWarning[]): ExtractedBookmarkNode[] {
  const bookmarkPath = safariSourcePath(profilePath, 'bookmarks')
  if (!bookmarkPath) return []
  const parsed = readPlistObject(bookmarkPath, warnings, 'bookmarks')
  if (!parsed) return []
  const root = safariBookmarkNode(parsed)
  return root?.type === 'folder' ? root.children : root ? [root] : []
}

function safariCookiePaths(home: string): string[] {
  return [
    join(home, 'Library', 'Containers', 'com.apple.Safari', 'Data', 'Library', 'Cookies', 'Cookies.binarycookies'),
    join(home, 'Library', 'Cookies', 'Cookies.binarycookies'),
  ]
}

function readNullTerminatedUtf8(buffer: Buffer, start: number, maxEnd: number): string {
  if (start < 0 || start >= maxEnd) return ''
  let end = start
  while (end < maxEnd && buffer[end] !== 0) end += 1
  return buffer.subarray(start, end).toString('utf8')
}

function readSafariCookieString(buffer: Buffer, cookieStart: number, cookieEnd: number, offset: number): string {
  if (!Number.isFinite(offset) || offset <= 0) return ''
  return readNullTerminatedUtf8(buffer, cookieStart + offset, cookieEnd)
}

function safariCookieTimestampToUnixMs(value: number): number | undefined {
  if (!Number.isFinite(value) || value <= 0) return undefined
  return Math.round((value + SAFARI_EPOCH_OFFSET_SECONDS) * 1000)
}

function parseSafariBinaryCookies(buffer: Buffer): ExtractedCookieSet {
  if (buffer.length < 8 || buffer.subarray(0, 4).toString('ascii') !== 'cook') {
    return { count: 0, entries: [] }
  }

  const pageCount = buffer.readUInt32BE(4)
  const pageSizesOffset = 8
  const pagesOffset = pageSizesOffset + pageCount * 4
  if (pageCount > 100_000 || pagesOffset > buffer.length) return { count: 0, entries: [] }

  const pageSizes: number[] = []
  for (let index = 0; index < pageCount; index += 1) {
    pageSizes.push(buffer.readUInt32BE(pageSizesOffset + index * 4))
  }

  const entries: ExtractedCookieSet['entries'] = []
  let pageStart = pagesOffset
  for (const pageSize of pageSizes) {
    const pageEnd = pageStart + pageSize
    if (pageSize < 12 || pageEnd > buffer.length) break
    const cookieCount = buffer.readUInt32LE(pageStart + 4)
    if (cookieCount > 100_000 || pageStart + 8 + cookieCount * 4 > pageEnd) {
      pageStart = pageEnd
      continue
    }

    for (let index = 0; index < cookieCount; index += 1) {
      const cookieOffset = buffer.readUInt32LE(pageStart + 8 + index * 4)
      const cookieStart = pageStart + cookieOffset
      if (cookieStart + 56 > pageEnd) continue
      const cookieSize = buffer.readUInt32LE(cookieStart)
      const cookieEnd = cookieStart + cookieSize
      if (cookieSize < 56 || cookieEnd > pageEnd) continue

      const flags = buffer.readUInt32LE(cookieStart + 8)
      const host = readSafariCookieString(buffer, cookieStart, cookieEnd, buffer.readUInt32LE(cookieStart + 16))
      const name = readSafariCookieString(buffer, cookieStart, cookieEnd, buffer.readUInt32LE(cookieStart + 20))
      const path = readSafariCookieString(buffer, cookieStart, cookieEnd, buffer.readUInt32LE(cookieStart + 24)) || '/'
      const value = readSafariCookieString(buffer, cookieStart, cookieEnd, buffer.readUInt32LE(cookieStart + 28))
      if (!host || !name) continue

      const expiresAt = safariCookieTimestampToUnixMs(buffer.readDoubleLE(cookieStart + 40))
      const createdAt = safariCookieTimestampToUnixMs(buffer.readDoubleLE(cookieStart + 48))
      entries.push({
        host,
        path,
        name,
        value,
        secure: (flags & 0x01) !== 0,
        httpOnly: (flags & 0x04) !== 0,
        hasExpire: Boolean(expiresAt),
        persistent: Boolean(expiresAt),
        ...(expiresAt ? { expiresAt } : {}),
        ...(createdAt ? { createdAt } : {}),
      })
    }

    pageStart = pageEnd
  }

  return { count: entries.length, entries }
}

function readSafariCookies(home: string, warnings: ProfileExtractorWarning[]): ExtractedCookieSet | undefined {
  const cookiePath = safariCookiePaths(home).find(pathExists)
  if (!cookiePath) return undefined
  try {
    return parseSafariBinaryCookies(readFileSync(cookiePath))
  } catch (error) {
    warnings.push(warning({
      code: 'safari_cookie_read_failed',
      message: `Could not read Safari cookies: ${errorMessage(error)}`,
      path: cookiePath,
      browser: 'safari',
      surface: 'cookies',
    }))
    return undefined
  }
}

function runUnzip(args: string[]): string {
  let lastError: unknown = null
  for (const unzipPath of UNZIP_CLI_CANDIDATES) {
    if (unzipPath.startsWith('/') && !pathExists(unzipPath)) continue
    try {
      return execFileSync(unzipPath, args, {
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024,
        timeout: 10_000,
      })
    } catch (error) {
      lastError = error
    }
  }
  throw new Error(`Could not read Safari export archive with unzip: ${errorMessage(lastError)}`)
}

function listArchiveEntries(archivePath: string): string[] {
  return runUnzip(['-Z1', archivePath])
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0 && !entry.endsWith('/') && !entry.startsWith('__MACOSX/'))
}

function findArchiveEntry(entries: readonly string[], fileName: string): string | null {
  return entries.find((entry) => basename(entry) === fileName) ?? null
}

function readArchiveText(archivePath: string, entry: string): string {
  return runUnzip(['-p', archivePath, entry])
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&#(\d+);/g, (_match, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_match, code) => String.fromCharCode(Number.parseInt(code, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim()
}

function stripHtml(value: string): string {
  return decodeHtmlEntities(value.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
}

function isHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0) return false
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

function parseSafariBookmarksHtml(html: string): ExtractedBookmarkNode[] {
  const root: ExtractedBookmarkFolder = {
    type: 'folder',
    title: 'Root',
    source: 'safari-archive-bookmarks',
    children: [],
  }
  const stack: ExtractedBookmarkFolder[] = [root]
  let pendingFolder: ExtractedBookmarkFolder | null = null

  for (const line of html.split(/\r?\n/)) {
    const h3 = line.match(/<H3\b[^>]*>([\s\S]*?)<\/H3>/i)
    if (h3) {
      const title = stripHtml(h3[1]) || 'Folder'
      const folder: ExtractedBookmarkFolder = {
        type: 'folder',
        title,
        source: 'safari-archive-bookmarks',
        children: [],
      }
      stack[stack.length - 1].children.push(folder)
      pendingFolder = folder
      continue
    }

    if (/<DL\b/i.test(line) && pendingFolder) {
      stack.push(pendingFolder)
      pendingFolder = null
      continue
    }

    if (/<\/DL>/i.test(line)) {
      if (stack.length > 1) stack.pop()
      pendingFolder = null
      continue
    }

    const anchor = line.match(/<A\b[^>]*\bHREF\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/A>/i)
    if (!anchor) continue

    const url = decodeHtmlEntities(anchor[1] ?? anchor[2] ?? anchor[3] ?? '')
    if (!isHttpUrl(url)) continue
    const title = stripHtml(anchor[4]) || url
    stack[stack.length - 1].children.push({
      type: 'bookmark',
      title,
      url,
      source: 'safari-archive-bookmarks',
    })
  }

  return root.children
}

function safariArchiveTimeUsecToUnixMs(value: unknown): number | undefined {
  const usec = Number(value)
  if (!Number.isFinite(usec) || usec <= 0) return undefined
  return Math.floor(usec / 1000)
}

function safariHistorySecondsToUnixMs(value: unknown): number | undefined {
  const seconds = valueAsNumber(value)
  if (seconds === undefined || seconds <= 0) return undefined
  return Math.round((seconds + SAFARI_EPOCH_OFFSET_SECONDS) * 1000)
}

function parseSafariArchiveHistorySummary(json: string): ExtractedHistorySummary {
  const parsed = JSON.parse(json) as { history?: Array<Record<string, unknown>> }
  const rawEntries = Array.isArray(parsed.history) ? parsed.history : []
  const entries: ExtractedHistoryEntry[] = []
  let latestVisitTime: number | undefined
  for (const entry of rawEntries) {
    const url = String(entry.url ?? '')
    if (!isHttpUrl(url)) continue
    const visitTime = safariArchiveTimeUsecToUnixMs(entry.time_usec)
    if (visitTime && (!latestVisitTime || visitTime > latestVisitTime)) {
      latestVisitTime = visitTime
    }
    entries.push({
      url,
      ...(valueAsString(entry.title) ? { title: valueAsString(entry.title) ?? undefined } : {}),
      ...(visitTime ? { lastVisitTime: visitTime, visits: [{ visitTime }] } : {}),
    })
  }
  return {
    count: entries.length,
    ...(latestVisitTime ? { latestVisitTime } : {}),
    entries,
  }
}

function parseCsvRows(input: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false

  for (let index = 0; index < input.length; index += 1) {
    const char = input[index]
    if (inQuotes) {
      if (char === '"') {
        if (input[index + 1] === '"') {
          field += '"'
          index += 1
        } else {
          inQuotes = false
        }
      } else {
        field += char
      }
      continue
    }

    if (char === '"') {
      inQuotes = true
    } else if (char === ',') {
      row.push(field)
      field = ''
    } else if (char === '\n') {
      row.push(field.replace(/\r$/, ''))
      if (row.some((value) => value.length > 0)) rows.push(row)
      row = []
      field = ''
    } else {
      field += char
    }
  }

  row.push(field.replace(/\r$/, ''))
  if (row.some((value) => value.length > 0)) rows.push(row)
  return rows
}

function parseSafariArchivePasswords(csv: string): ExtractedPasswordEntry[] {
  const rows = parseCsvRows(csv.replace(/^\uFEFF/, ''))
  const [headers, ...records] = rows
  if (!headers) return []
  const headerIndexes = new Map(headers.map((header, index) => [header.trim().toLowerCase(), index]))
  const urlIndex = headerIndexes.get('url') ?? -1
  const usernameIndex = headerIndexes.get('username') ?? -1
  const passwordIndex = headerIndexes.get('password') ?? -1
  if (urlIndex < 0 || passwordIndex < 0) return []

  return records
    .map((record) => ({
      origin: record[urlIndex]?.trim() ?? '',
      username: usernameIndex >= 0 ? record[usernameIndex]?.trim() ?? '' : '',
      password: record[passwordIndex] ?? '',
    }))
    .filter((entry) => isHttpUrl(entry.origin) && entry.password.length > 0)
}

function readSafariArchive(
  archivePath: string | undefined,
  warnings: ProfileExtractorWarning[],
  options: { includePasswords?: boolean } = {},
): SafariArchiveData | null {
  if (!archivePath) return null
  if (!pathExists(archivePath)) {
    warnings.push(warning({
      code: 'safari_archive_not_found',
      message: `Safari export archive was not found at ${archivePath}.`,
      path: archivePath,
      browser: 'safari',
    }))
    return null
  }

  try {
    const entries = listArchiveEntries(archivePath)
    const archiveWarnings: ProfileExtractorWarning[] = []
    const bookmarksEntry = findArchiveEntry(entries, 'Bookmarks.html')
    const historyEntry = findArchiveEntry(entries, 'History.json')
    const passwordsEntry = findArchiveEntry(entries, 'Passwords.csv')

    const bookmarks = bookmarksEntry
      ? parseSafariBookmarksHtml(readArchiveText(archivePath, bookmarksEntry))
      : []
    if (!bookmarksEntry) {
      archiveWarnings.push(warning({
        code: 'safari_archive_missing_bookmarks',
        message: 'Safari export archive did not include Bookmarks.html.',
        path: archivePath,
        browser: 'safari',
        surface: 'bookmarks',
      }))
    }

    const history = historyEntry
      ? parseSafariArchiveHistorySummary(readArchiveText(archivePath, historyEntry))
      : undefined
    if (!historyEntry) {
      archiveWarnings.push(warning({
        code: 'safari_archive_missing_history',
        message: 'Safari export archive did not include History.json.',
        path: archivePath,
        browser: 'safari',
        surface: 'history',
      }))
    }

    const passwords = passwordsEntry && options.includePasswords
      ? parseSafariArchivePasswords(readArchiveText(archivePath, passwordsEntry))
      : []

    if (passwordsEntry && !options.includePasswords) {
      archiveWarnings.push(warning({
        code: 'safari_archive_passwords_ignored',
        message: 'Safari export archive includes Passwords.csv, but password extraction was not requested.',
        path: archivePath,
        browser: 'safari',
        surface: 'passwords',
        recoverable: true,
      }))
    }

    return {
      bookmarks,
      passwords,
      ...(history ? { history } : {}),
      warnings: archiveWarnings,
    }
  } catch (error) {
    warnings.push(warning({
      code: 'safari_archive_read_failed',
      message: `Could not read Safari export archive: ${errorMessage(error)}`,
      path: archivePath,
      browser: 'safari',
    }))
    return null
  }
}

function collectUrlRecords(
  value: unknown,
  tabs: ExtractedTabsSnapshot['tabs'],
  groupName: string | null = null,
): void {
  if (Array.isArray(value)) {
    for (const child of value) collectUrlRecords(child, tabs, groupName)
    return
  }
  if (!isRecord(value)) return

  const nextGroupName = valueAsString(value.GroupName)
    ?? valueAsString(value.TabGroupTitle)
    ?? valueAsString(value.title)
    ?? groupName
  const url = valueAsString(value.URL)
    ?? valueAsString(value.url)
    ?? valueAsString(value.TabURL)
    ?? valueAsString(value.URLString)
  if (url && isImportableRestoredUrl(url)) {
    const title = valueAsString(value.Title)
      ?? valueAsString(value.title)
      ?? valueAsString(value.TabTitle)
      ?? undefined
    const groupId = nextGroupName ? arcImportedGroupId(nextGroupName) : undefined
    tabs.push({
      url,
      ...(title ? { title } : {}),
      ...(groupId ? { groupId } : {}),
    })
  }

  for (const child of Object.values(value)) {
    if (child === url) continue
    collectUrlRecords(child, tabs, nextGroupName)
  }
}

function readSafariLastSession(profilePath: string, warnings: ProfileExtractorWarning[]): ExtractedTabsSnapshot | null {
  const lastSessionPath = safariSourcePath(profilePath, 'lastSession')
  if (!lastSessionPath) return null
  const parsed = readPlistObject(lastSessionPath, warnings, 'tabs')
  if (!parsed) return null
  const tabs: ExtractedTabsSnapshot['tabs'] = []
  collectUrlRecords(parsed, tabs)
  if (tabs.length === 0) return null
  const groupIndexes = new Map<string, number[]>()
  for (const [index, tab] of tabs.entries()) {
    if (!tab.groupId) continue
    const indexes = groupIndexes.get(tab.groupId) ?? []
    indexes.push(index)
    groupIndexes.set(tab.groupId, indexes)
  }
  const groups = [...groupIndexes.entries()].map(([id, tabIndexes]) => ({
    id,
    name: id.replace(/^imported-/, '').replace(/-/g, ' ') || 'Safari Group',
    collapsed: false,
    createdAt: Date.now(),
    tabIndexes,
  }))
  return {
    version: 1,
    tabs,
    groups,
    activeTabIndex: 0,
  }
}

function buildSafariSqliteTabsSnapshot(
  dbPath: string,
  tableName: string,
  warnings: ProfileExtractorWarning[],
  sourceLabel: string,
): ExtractedTabsSnapshot | null {
  if (!sqliteTableExists(dbPath, tableName)) return null

  let columns: string[] = []
  try {
    columns = sqliteTableColumns(dbPath, tableName)
  } catch (error) {
    warnings.push(warning({
      code: 'sqlite_schema_read_failed',
      message: `Could not inspect Safari ${basename(dbPath)} ${tableName} schema: ${errorMessage(error)}`,
      path: dbPath,
      surface: 'tabs',
    }))
    return null
  }

  const urlColumn = pickSqliteColumn(columns, ['url', 'URL', 'tab_url', 'current_url'])
  if (!urlColumn) return null
  const titleColumn = pickSqliteColumn(columns, ['title', 'Title', 'page_title', 'tab_title'])
  const groupColumn = pickSqliteColumn(columns, ['tab_group_uuid', 'tab_group_id', 'group_id', 'owning_tab_group_uuid', 'device_uuid'])
  const orderColumn = pickSqliteColumn(columns, ['display_order', 'tab_index', 'position', 'ordering', 'sort_order', 'last_viewed_time', 'lastViewedTime'])
  const idColumn = pickSqliteColumn(columns, ['uuid', 'id', 'tab_uuid', 'identifier'])

  const selectedColumns = [
    'rowid AS __rowid',
    `${sqliteIdentifier(urlColumn)} AS __url`,
    titleColumn ? `${sqliteIdentifier(titleColumn)} AS __title` : 'NULL AS __title',
    groupColumn ? `${sqliteIdentifier(groupColumn)} AS __group_id` : 'NULL AS __group_id',
    idColumn ? `${sqliteIdentifier(idColumn)} AS __source_id` : 'NULL AS __source_id',
  ]
  const orderSql = orderColumn ? `ORDER BY ${sqliteIdentifier(orderColumn)}, rowid` : 'ORDER BY rowid'

  let rows: Array<Record<string, unknown>> = []
  try {
    rows = querySqliteSnapshot(dbPath, `
      SELECT ${selectedColumns.join(', ')}
      FROM ${sqliteIdentifier(tableName)}
      WHERE length(${sqliteIdentifier(urlColumn)}) > 0
      ${orderSql}
    `)
  } catch (error) {
    warnings.push(warning({
      code: 'sqlite_read_failed',
      message: `Could not read Safari ${basename(dbPath)} ${tableName}: ${errorMessage(error)}`,
      path: dbPath,
      surface: 'tabs',
    }))
    return null
  }

  const tabs: ExtractedTabsSnapshot['tabs'] = []
  const groupIndexes = new Map<string, number[]>()
  for (const row of rows) {
    const url = valueAsString(row.__url)
    if (!url || !isImportableRestoredUrl(url)) continue
    const title = valueAsString(row.__title) ?? undefined
    const rawGroupId = valueAsString(row.__group_id)
    const groupId = rawGroupId ? `safari-${rawGroupId}` : undefined
    const index = tabs.length
    tabs.push({
      url,
      ...(title ? { title } : {}),
      ...(groupId ? { groupId } : {}),
      ...(valueAsString(row.__source_id) ? { sourceId: valueAsString(row.__source_id) ?? undefined } : {}),
    })
    if (groupId) {
      const indexes = groupIndexes.get(groupId) ?? []
      indexes.push(index)
      groupIndexes.set(groupId, indexes)
    }
  }

  if (tabs.length === 0) return null
  return {
    version: 1,
    tabs,
    groups: [...groupIndexes.entries()].map(([id, tabIndexes], index) => ({
      id,
      name: `${sourceLabel} Group ${index + 1}`,
      collapsed: false,
      createdAt: Date.now(),
      tabIndexes,
    })),
    activeTabIndex: 0,
  }
}

function readSafariBrowserState(profilePath: string, warnings: ProfileExtractorWarning[]): ExtractedTabsSnapshot | null {
  const dbPath = safariSourcePath(profilePath, 'browserState')
  if (!dbPath || !pathExists(dbPath)) return null
  return buildSafariSqliteTabsSnapshot(dbPath, 'tabs', warnings, 'Safari')
}

function readSafariCloudTabs(profilePath: string, warnings: ProfileExtractorWarning[]): ExtractedTabsSnapshot | null {
  const dbPath = safariSourcePath(profilePath, 'cloudTabs')
  if (!dbPath || !pathExists(dbPath)) return null
  return buildSafariSqliteTabsSnapshot(dbPath, 'cloud_tabs', warnings, 'iCloud Tabs')
}

function readSafariTabsSnapshot(profilePath: string, warnings: ProfileExtractorWarning[]): ExtractedTabsSnapshot | null {
  return readSafariLastSession(profilePath, warnings)
    ?? readSafariBrowserState(profilePath, warnings)
    ?? readSafariCloudTabs(profilePath, warnings)
}

function safariHistorySummary(profilePath: string, warnings: ProfileExtractorWarning[]): ExtractedHistorySummary | undefined {
  const historyPath = safariSourcePath(profilePath, 'history')
  if (!historyPath || !pathExists(historyPath)) return undefined
  try {
    if (!sqliteTableExists(historyPath, 'history_items') || !sqliteTableExists(historyPath, 'history_visits')) {
      return undefined
    }
    const itemColumns = sqliteTableColumns(historyPath, 'history_items')
    const visitColumns = sqliteTableColumns(historyPath, 'history_visits')
    const itemIdColumn = pickSqliteColumn(itemColumns, ['id'])
    const itemUrlColumn = pickSqliteColumn(itemColumns, ['url', 'URL'])
    const itemTitleColumn = pickSqliteColumn(itemColumns, ['title'])
    const itemVisitCountColumn = pickSqliteColumn(itemColumns, ['visit_count', 'visitCount'])
    const visitIdColumn = pickSqliteColumn(visitColumns, ['id'])
    const visitItemColumn = pickSqliteColumn(visitColumns, ['history_item', 'history_item_id'])
    const visitTitleColumn = pickSqliteColumn(visitColumns, ['title'])
    const visitTimeColumn = pickSqliteColumn(visitColumns, ['visit_time', 'visitTime'])
    const visitOriginColumn = pickSqliteColumn(visitColumns, ['origin', 'from_visit'])
    const visitAttributesColumn = pickSqliteColumn(visitColumns, ['attributes', 'transition'])

    if (!itemIdColumn || !itemUrlColumn || !visitItemColumn || !visitTimeColumn) {
      return undefined
    }

    const rows = querySqliteSnapshot(historyPath, `
      SELECT
        history_items.${sqliteIdentifier(itemIdColumn)} AS __item_id,
        history_items.${sqliteIdentifier(itemUrlColumn)} AS __url,
        ${itemTitleColumn ? `history_items.${sqliteIdentifier(itemTitleColumn)}` : 'NULL'} AS __item_title,
        ${itemVisitCountColumn ? `history_items.${sqliteIdentifier(itemVisitCountColumn)}` : 'NULL'} AS __visit_count,
        ${visitIdColumn ? `history_visits.${sqliteIdentifier(visitIdColumn)}` : 'NULL'} AS __visit_id,
        ${visitTitleColumn ? `history_visits.${sqliteIdentifier(visitTitleColumn)}` : 'NULL'} AS __visit_title,
        history_visits.${sqliteIdentifier(visitTimeColumn)} AS __visit_time,
        ${visitOriginColumn ? `history_visits.${sqliteIdentifier(visitOriginColumn)}` : 'NULL'} AS __origin,
        ${visitAttributesColumn ? `history_visits.${sqliteIdentifier(visitAttributesColumn)}` : 'NULL'} AS __attributes
      FROM history_visits
      INNER JOIN history_items
        ON history_items.${sqliteIdentifier(itemIdColumn)} = history_visits.${sqliteIdentifier(visitItemColumn)}
      WHERE length(history_items.${sqliteIdentifier(itemUrlColumn)}) > 0
      ORDER BY history_visits.${sqliteIdentifier(visitTimeColumn)} DESC, ${visitIdColumn ? `history_visits.${sqliteIdentifier(visitIdColumn)}` : 'history_visits.rowid'} DESC
    `)
    const entries: ExtractedHistoryEntry[] = []
    const entriesById = new Map<string, ExtractedHistoryEntry>()
    let latestVisitTime: number | undefined

    for (const row of rows) {
      const url = valueAsString(row.__url)
      if (!url || !isImportableRestoredUrl(url)) continue
      const id = valueAsString(row.__item_id) ?? valueAsNumber(row.__item_id)?.toString()
      if (!id) continue
      let entry = entriesById.get(id)
      const visitTime = safariHistorySecondsToUnixMs(row.__visit_time)
      if (visitTime && (!latestVisitTime || visitTime > latestVisitTime)) {
        latestVisitTime = visitTime
      }
      if (!entry) {
        entry = {
          id,
          url,
          ...(valueAsString(row.__visit_title) ?? valueAsString(row.__item_title)
            ? { title: valueAsString(row.__visit_title) ?? valueAsString(row.__item_title) ?? undefined }
            : {}),
          ...(valueAsNumber(row.__visit_count) !== undefined ? { visitCount: valueAsNumber(row.__visit_count) } : {}),
        }
        entries.push(entry)
        entriesById.set(id, entry)
      }
      const visit: ExtractedHistoryVisit = {
        ...(valueAsString(row.__visit_id) ? { id: valueAsString(row.__visit_id) ?? undefined } : {}),
        ...(visitTime ? { visitTime } : {}),
        ...(valueAsNumber(row.__attributes) !== undefined ? { transition: valueAsNumber(row.__attributes) } : {}),
        ...(valueAsString(row.__origin) ? { fromVisitId: valueAsString(row.__origin) ?? undefined } : {}),
      }
      entry.visits = entry.visits ? [...entry.visits, visit] : [visit]
      if (visitTime && (!entry.lastVisitTime || visitTime > entry.lastVisitTime)) {
        entry.lastVisitTime = visitTime
      }
    }

    return {
      count: entries.length,
      ...(latestVisitTime ? { latestVisitTime } : {}),
      entries,
    }
  } catch (error) {
    warnings.push(warning({
      code: 'sqlite_read_failed',
      message: `Could not read Safari History.db: ${errorMessage(error)}`,
      path: historyPath,
      surface: 'history',
    }))
    return undefined
  }
}

function safariPreferences(home: string, warnings: ProfileExtractorWarning[]): Record<string, unknown> | null {
  const candidates = [
    join(home, 'Library', 'Containers', 'com.apple.Safari', 'Data', 'Library', 'Preferences', 'com.apple.Safari.plist'),
    join(home, 'Library', 'Preferences', 'com.apple.Safari.plist'),
  ]
  for (const candidate of candidates) {
    const prefs = readPlistObject(candidate, warnings, 'preferences')
    if (prefs) return prefs
  }
  return null
}

function readSafariFaviconsFromDb(dbPath: string, warnings: ProfileExtractorWarning[]): ExtractedFaviconSet | undefined {
  const pageTable = findSqliteTable(dbPath, ['page_url', 'PageURL', 'page_urls'])
  const iconTable = findSqliteTable(dbPath, ['icon_info', 'IconInfo', 'icons'])
  if (!pageTable || !iconTable) return undefined

  try {
    const pageColumns = sqliteTableColumns(dbPath, pageTable)
    const iconColumns = sqliteTableColumns(dbPath, iconTable)
    const dataTable = findSqliteTable(dbPath, ['icon_data', 'IconData', 'favicon_bitmaps'])
    const dataColumns = dataTable ? sqliteTableColumns(dbPath, dataTable) : []

    const pageUrlColumn = pickSqliteColumn(pageColumns, ['url', 'page_url', 'URL'])
    const pageIconColumn = pickSqliteColumn(pageColumns, ['icon_info_uuid', 'icon_uuid', 'icon_id', 'uuid'])
    const iconIdColumn = pickSqliteColumn(iconColumns, ['uuid', 'id', 'icon_id'])
    const iconUrlColumn = pickSqliteColumn(iconColumns, ['url', 'icon_url', 'URL'])
    if (!pageUrlColumn || !pageIconColumn || !iconIdColumn || !iconUrlColumn) return undefined

    const selectedColumns = [
      `p.${sqliteIdentifier(pageUrlColumn)} AS __page_url`,
      `i.${sqliteIdentifier(iconUrlColumn)} AS __icon_url`,
      'NULL AS __icon_type',
    ]
    let joinData = ''
    const dataJoinColumn = dataTable
      ? ['icon_info_uuid', 'icon_uuid', 'icon_id', 'uuid']
          .map((candidate) => pickSqliteColumn(dataColumns, [candidate]))
          .find((entry): entry is string => entry !== null) ?? null
      : null
    if (dataTable && dataJoinColumn) {
      joinData = `LEFT JOIN ${sqliteIdentifier(dataTable)} d ON d.${sqliteIdentifier(dataJoinColumn)} = i.${sqliteIdentifier(iconIdColumn)}`
      const dataWidthColumn = pickSqliteColumn(dataColumns, ['width'])
      const dataHeightColumn = pickSqliteColumn(dataColumns, ['height'])
      const dataUpdatedColumn = pickSqliteColumn(dataColumns, ['timestamp', 'stamp', 'last_updated'])
      const dataImageColumn = pickSqliteColumn(dataColumns, ['data', 'image_data'])
      const dataMimeColumn = pickSqliteColumn(dataColumns, ['mime_type', 'type'])
      selectedColumns.push(
        dataWidthColumn ? `d.${sqliteIdentifier(dataWidthColumn)} AS __width` : 'NULL AS __width',
        dataHeightColumn ? `d.${sqliteIdentifier(dataHeightColumn)} AS __height` : 'NULL AS __height',
        dataUpdatedColumn ? `d.${sqliteIdentifier(dataUpdatedColumn)} AS __last_updated` : 'NULL AS __last_updated',
        'NULL AS __last_requested',
        dataImageColumn ? `hex(d.${sqliteIdentifier(dataImageColumn)}) AS __image_hex` : 'NULL AS __image_hex',
        dataMimeColumn ? `d.${sqliteIdentifier(dataMimeColumn)} AS __mime_type` : 'NULL AS __mime_type',
      )
    } else {
      selectedColumns.push(
        'NULL AS __width',
        'NULL AS __height',
        'NULL AS __last_updated',
        'NULL AS __last_requested',
        'NULL AS __image_hex',
        'NULL AS __mime_type',
      )
    }

    const rows = querySqliteSnapshot(dbPath, `
      SELECT ${selectedColumns.join(', ')}
      FROM ${sqliteIdentifier(pageTable)} p
      INNER JOIN ${sqliteIdentifier(iconTable)} i
        ON p.${sqliteIdentifier(pageIconColumn)} = i.${sqliteIdentifier(iconIdColumn)}
      ${joinData}
      WHERE length(i.${sqliteIdentifier(iconUrlColumn)}) > 0
      ORDER BY p.${sqliteIdentifier(pageUrlColumn)}, i.${sqliteIdentifier(iconUrlColumn)}
    `)

    const entriesByKey = new Map<string, ExtractedFaviconEntry>()
    for (const row of rows) {
      const iconUrl = valueAsString(row.__icon_url)
      if (!iconUrl) continue
      const pageUrl = valueAsString(row.__page_url) ?? undefined
      const key = `${pageUrl ?? ''}\u0000${iconUrl}`
      let entry = entriesByKey.get(key)
      if (!entry) {
        entry = {
          ...(pageUrl ? { pageUrl } : {}),
          iconUrl,
          bitmaps: [],
        }
        entriesByKey.set(key, entry)
      }
      const bitmap = faviconBitmapFromRow(row)
      if (Object.keys(bitmap).length > 0) entry.bitmaps.push(bitmap)
    }

    const entries = [...entriesByKey.values()]
    return entries.length > 0 ? { count: entries.length, entries } : undefined
  } catch (error) {
    warnings.push(warning({
      code: 'sqlite_read_failed',
      message: `Could not read Safari favicon database: ${errorMessage(error)}`,
      path: dbPath,
      browser: 'safari',
      surface: 'favicons',
    }))
    return undefined
  }
}

function readSafariFavicons(profilePath: string, warnings: ProfileExtractorWarning[]): ExtractedFaviconSet | undefined {
  const candidates = safariSourcePaths(profilePath, 'favicons')
  for (const candidate of candidates) {
    if (!pathExists(candidate)) continue
    const favicons = readSafariFaviconsFromDb(candidate, warnings)
    if (favicons) return favicons
  }
  return undefined
}

function readSafariSiteStorage(profilePath: string): ExtractedSiteStorageInventory | undefined {
  const storageRoots: Array<{ type: ExtractedSiteStorageType; relativePath: string; includeChildren?: boolean }> = [
    { type: 'localStorage', relativePath: 'LocalStorage', includeChildren: true },
    { type: 'indexedDB', relativePath: 'IndexedDB', includeChildren: true },
    { type: 'serviceWorker', relativePath: 'ServiceWorkers', includeChildren: true },
    { type: 'cacheStorage', relativePath: 'CacheStorage', includeChildren: true },
    { type: 'other', relativePath: 'Databases', includeChildren: true },
  ]

  const entries: ExtractedSiteStorageEntry[] = []
  for (const root of storageRoots) {
    const rootPath = join(profilePath, root.relativePath)
    if (!pathExists(rootPath)) continue
    entries.push(storageEntry(root.type, rootPath))
    if (root.includeChildren) collectStorageChildren(root.type, rootPath, entries)
  }
  return entries.length > 0 ? { count: entries.length, entries } : undefined
}

function liveWindowsToSnapshot(liveWindows: readonly ExtractedLiveWindow[]): ExtractedTabsSnapshot | null {
  const tabs: ExtractedTab[] = []
  let activeTabIndex: number | null = null
  for (const window of liveWindows) {
    const firstIndex = tabs.length
    for (const tab of window.tabs) {
      const index = tabs.length
      tabs.push(tab)
      if (tab.active && activeTabIndex === null) activeTabIndex = index
    }
    if (activeTabIndex === null && window.activeTabIndex !== null && window.activeTabIndex < window.tabs.length) {
      activeTabIndex = firstIndex + window.activeTabIndex
    }
  }
  return tabs.length > 0
    ? {
        version: 1,
        tabs,
        groups: [],
        activeTabIndex: activeTabIndex ?? 0,
      }
    : null
}

function readRawArcSidebar(userDataPath: string): Record<string, unknown> | undefined {
  const candidates = [
    join(dirname(userDataPath), 'StorableSidebar.json'),
    join(userDataPath, 'StorableSidebar.json'),
  ]
  for (const candidate of candidates) {
    const value = readJsonFile(candidate)
    if (isRecord(value)) return value
  }
  return undefined
}

function readRawDiaProfileContainers(userDataPath: string): Record<string, unknown> | undefined {
  const value = readJsonFile(join(dirname(userDataPath), 'StorableProfileContainers.json'))
  return isRecord(value) ? value : undefined
}

export function extractProfile(
  profile: ExtractedProfileCandidate,
  options: ExtractProfilesOptions = {},
): BrowserProfileExtraction {
  const internalOptions = options as InternalExtractOptions
  if (profile.browser === 'safari') {
    return extractSafariProfile(profile, internalOptions)
  }
  return extractChromiumProfile(profile, internalOptions)
}

function extractChromiumProfile(
  profile: ExtractedProfileCandidate,
  options: InternalExtractOptions,
): BrowserProfileExtraction {
  const warnings = [...profile.warnings]
  const includePreferences = options.includePreferences !== false
  const includeBookmarks = options.includeBookmarks !== false
  const includeHistory = options.includeHistory !== false
  const includeDownloadHistory = options.includeDownloadHistory !== false
  const includeCookies = options.includeCookies === true
  const includePasswords = options.includePasswords === true
  const includeCreditCards = options.includeCreditCards === true
  const includeAutofill = options.includeAutofill !== false
  const includeFavicons = options.includeFavicons !== false
  const includeSiteStorage = options.includeSiteStorage !== false
  const includeLiveTabs = options.includeLiveTabs === true
  const timeoutMs = options.osascriptTimeoutMs ?? DEFAULT_OSASCRIPT_TIMEOUT_MS
  const profileDirectoryName = basename(profile.profilePath)
  const selectedSecretSurface: ProfileExtractorSurface | null = includePasswords
    ? 'passwords'
    : includeCookies
      ? 'cookies'
      : includeCreditCards
        ? 'creditCards'
        : null

  let tabs = collectAndContinue(
    warnings,
    {
      code: 'tabs_extract_failed',
      message: `Could not read saved ${profile.browserName} tabs`,
      path: join(profile.profilePath, 'Sessions'),
      browser: profile.browser,
      surface: 'tabs',
    },
    () => profile.pendingTabsSnapshot ?? readChromiumLastTabsSnapshot(profile.profilePath),
    profile.pendingTabsSnapshot ?? null,
  )
  if (profile.browser === 'dia' && profile.userDataPath) {
    if (options.allowKeychainAccess) {
      try {
        const encryptedDiaTabs = readDiaEncryptedPinnedTabsSnapshot(profile.userDataPath, profileDirectoryName)
        tabs = mergePinnedTabsByUrl(tabs ?? { version: 1, tabs: [], groups: [], activeTabIndex: null }, encryptedDiaTabs)
      } catch (error) {
        warnings.push(warning({
          code: 'dia_encrypted_pinned_tabs_failed',
          message: `Could not read Dia encrypted pinned tabs and tab groups: ${errorMessage(error)}`,
          path: join(profile.userDataPath, profileDirectoryName, 'tabs.db'),
          browser: 'dia',
          surface: 'diaPinnedTabs',
        }))
      }
    } else if (pathExists(join(profile.profilePath, 'tabs.db'))) {
      warnings.push(warning({
        code: 'dia_keychain_not_requested',
        message: 'Dia tabs.db exists, but encrypted pinned tabs and tab groups were skipped because allowKeychainAccess is false.',
        path: join(profile.profilePath, 'tabs.db'),
        browser: 'dia',
        surface: 'diaPinnedTabs',
      }))
    }
  }

  const bookmarksPath = chromiumSourcePath(profile.profilePath, 'bookmarks')
  const bookmarks = includeBookmarks
    ? collectAndContinue(
        warnings,
        {
          code: 'bookmarks_extract_failed',
          message: `Could not read ${profile.browserName} bookmarks`,
          path: bookmarksPath ?? profile.profilePath,
          browser: profile.browser,
          surface: 'bookmarks',
        },
        () => readChromiumBookmarks(profile.profilePath, warnings),
        [],
      )
    : []
  const preferencesPath = chromiumSourcePath(profile.profilePath, 'preferences')
  const preferences = includePreferences
    ? collectAndContinue(
        warnings,
        {
          code: 'preferences_extract_failed',
          message: `Could not read ${profile.browserName} preferences`,
          path: preferencesPath ?? profile.profilePath,
          browser: profile.browser,
          surface: 'preferences',
        },
        () => (preferencesPath ? readJsonObject(preferencesPath, warnings, 'preferences') : null),
        null,
      )
    : null
  const liveWindows = includeLiveTabs
    ? collectAndContinue(
        warnings,
        {
          code: 'live_tabs_failed',
          message: `Could not read ${profile.browserName} live tabs`,
          path: profile.profilePath,
          browser: profile.browser,
          surface: 'liveTabs',
        },
        () => readCachedLiveTabs(profile.browser, timeoutMs, warnings, options),
        [],
      )
    : undefined
  if (!tabs && liveWindows?.length) tabs = liveWindowsToSnapshot(liveWindows)

  const localStatePath = profile.userDataPath ? chromiumSourcePath(profile.userDataPath, 'localState') : null
  const localState = profile.userDataPath
    ? collectAndContinue(
        warnings,
        {
          code: 'local_state_read_failed',
          message: `Could not read ${profile.browserName} Local State`,
          path: localStatePath ?? profile.userDataPath,
          browser: profile.browser,
          surface: 'preferences',
        },
        () => (localStatePath ? readJsonObject(localStatePath, warnings, 'preferences') ?? undefined : undefined),
        undefined,
      )
    : undefined
  const bookmarkFolders = [
    ...foldersFromBookmarks(bookmarks),
    ...foldersFromTabsSnapshot(tabs),
  ]
  const chromiumSecret = selectedSecretSurface
    ? chromiumSecretForSelectedExtraction(profile.browser, warnings, selectedSecretSurface, options.allowKeychainAccess)
    : null
  const history = includeHistory
    ? collectAndContinue(
        warnings,
        {
          code: 'history_extract_failed',
          message: `Could not read ${profile.browserName} history`,
          path: chromiumSourcePath(profile.profilePath, 'history') ?? profile.profilePath,
          browser: profile.browser,
          surface: 'history',
        },
        () => chromiumHistorySummary(profile.profilePath, warnings),
        undefined,
      )
    : undefined
  const downloadHistory = includeDownloadHistory
    ? collectAndContinue(
        warnings,
        {
          code: 'download_history_extract_failed',
          message: `Could not read ${profile.browserName} download history`,
          path: chromiumSourcePath(profile.profilePath, 'history') ?? profile.profilePath,
          browser: profile.browser,
          surface: 'downloadHistory',
        },
        () => chromiumDownloadHistorySummary(profile.profilePath, warnings),
        undefined,
      )
    : undefined
  const cookies = includeCookies
    ? collectAndContinue(
        warnings,
        {
          code: 'cookies_extract_failed',
          message: `Could not read ${profile.browserName} cookies`,
          path: chromiumCookiePath(profile.profilePath) ?? profile.profilePath,
          browser: profile.browser,
          surface: 'cookies',
        },
        () => readChromiumCookies(profile.profilePath, profile.browser, chromiumSecret, warnings),
        undefined,
      )
    : undefined
  const passwords = includePasswords
    ? collectAndContinue(
        warnings,
        {
          code: 'passwords_extract_failed',
          message: `Could not read ${profile.browserName} passwords`,
          path: chromiumPasswordDbPaths(profile.profilePath)[0] ?? profile.profilePath,
          browser: profile.browser,
          surface: 'passwords',
        },
        () => readChromiumPasswords(profile.profilePath, profile.browser, chromiumSecret, warnings),
        undefined,
      )
    : undefined
  const creditCards = includeCreditCards
    ? collectAndContinue(
        warnings,
        {
          code: 'credit_cards_extract_failed',
          message: `Could not read ${profile.browserName} credit cards`,
          path: chromiumSourcePath(profile.profilePath, 'webData') ?? profile.profilePath,
          browser: profile.browser,
          surface: 'creditCards',
        },
        () => readChromiumCreditCards(profile.profilePath, profile.browser, chromiumSecret, warnings),
        undefined,
      )
    : undefined
  const autofill = includeAutofill
    ? collectAndContinue(
        warnings,
        {
          code: 'autofill_extract_failed',
          message: `Could not read ${profile.browserName} autofill data`,
          path: chromiumSourcePath(profile.profilePath, 'webData') ?? profile.profilePath,
          browser: profile.browser,
          surface: 'autofill',
        },
        () => chromiumAutofillSummary(profile.profilePath, warnings),
        undefined,
      )
    : undefined
  const favicons = includeFavicons
    ? collectAndContinue(
        warnings,
        {
          code: 'favicons_extract_failed',
          message: `Could not read ${profile.browserName} favicons`,
          path: chromiumSourcePath(profile.profilePath, 'favicons') ?? profile.profilePath,
          browser: profile.browser,
          surface: 'favicons',
        },
        () => readChromiumFavicons(profile.profilePath, warnings),
        undefined,
      )
    : undefined
  const siteStorage = includeSiteStorage
    ? collectAndContinue(
        warnings,
        {
          code: 'site_storage_extract_failed',
          message: `Could not read ${profile.browserName} site storage inventory`,
          path: profile.profilePath,
          browser: profile.browser,
          surface: 'siteStorage',
        },
        () => readChromiumSiteStorage(profile.profilePath),
        undefined,
      )
    : undefined
  const arcSidebar = profile.browser === 'arc' && profile.userDataPath
    ? (() => {
        const userDataPath = profile.userDataPath
        return collectAndContinue(
          warnings,
          {
            code: 'raw_arc_sidebar_read_failed',
            message: 'Could not read Arc sidebar source metadata',
            path: userDataPath,
            browser: 'arc',
          },
          () => readRawArcSidebar(userDataPath),
          undefined,
        )
      })()
    : undefined
  const diaProfileContainers = profile.browser === 'dia' && profile.userDataPath
    ? (() => {
        const userDataPath = profile.userDataPath
        return collectAndContinue(
          warnings,
          {
            code: 'raw_dia_profile_containers_read_failed',
            message: 'Could not read Dia profile container metadata',
            path: userDataPath,
            browser: 'dia',
          },
          () => readRawDiaProfileContainers(userDataPath),
          undefined,
        )
      })()
    : undefined

  return {
    version: 1,
    browser: profile.browser,
    browserName: profile.browserName,
    profileName: profile.profileName,
    ...(profile.profileDetail ? { profileDetail: profile.profileDetail } : {}),
    profilePath: profile.profilePath,
    ...(profile.userDataPath ? { userDataPath: profile.userDataPath } : {}),
    ...(profile.workspaceId ? { workspaceId: profile.workspaceId } : {}),
    ...(profile.workspaceName ? { workspaceName: profile.workspaceName } : {}),
    ...(profile.isWorkspaceProfile ? { isWorkspaceProfile: true } : {}),
    extractedAt: new Date().toISOString(),
    supportedSurfaces: profile.supportedSurfaces,
    tabs,
    bookmarks,
    bookmarkFolders,
    preferences,
    ...(includeHistory ? { history } : {}),
    ...(includeDownloadHistory ? { downloadHistory } : {}),
    ...(includeCookies ? { cookies } : {}),
    ...(includePasswords ? { passwords } : {}),
    ...(includeCreditCards ? { creditCards } : {}),
    ...(includeAutofill ? { autofill } : {}),
    ...(includeFavicons ? { favicons } : {}),
    ...(includeSiteStorage ? { siteStorage } : {}),
    ...(liveWindows ? { liveWindows } : {}),
    raw: {
      ...(localState ? { localState } : {}),
      ...(arcSidebar ? { arcSidebar } : {}),
      ...(diaProfileContainers ? { diaProfileContainers } : {}),
    },
    warnings,
  }
}

function extractSafariProfile(
  profile: ExtractedProfileCandidate,
  options: InternalExtractOptions,
): BrowserProfileExtraction {
  const warnings = [...profile.warnings]
  const home = options.homeDir ?? homedir()
  const includePreferences = options.includePreferences !== false
  const includeBookmarks = options.includeBookmarks !== false
  const includeHistory = options.includeHistory !== false
  const includeCookies = options.includeCookies === true
  const includePasswords = options.includePasswords === true
  const includeCreditCards = options.includeCreditCards === true
  const includeFavicons = options.includeFavicons !== false
  const includeSiteStorage = options.includeSiteStorage !== false
  const includeLiveTabs = options.includeLiveTabs === true
  const timeoutMs = options.osascriptTimeoutMs ?? DEFAULT_OSASCRIPT_TIMEOUT_MS

  if (includePasswords && !options.safariArchivePath) {
    warnings.push(warning({
      code: 'safari_archive_required',
      message: 'Safari password extraction requires a user-selected Safari export archive containing Passwords.csv.',
      path: profile.profilePath,
      browser: 'safari',
      surface: 'passwords',
      requiresUserConsent: true,
      recoverable: true,
    }))
  }
  const safariArchive = collectAndContinue(
    warnings,
    {
      code: 'safari_archive_read_failed',
      message: 'Could not read Safari export archive',
      path: options.safariArchivePath ?? profile.profilePath,
      browser: 'safari',
    },
    () => readSafariArchive(options.safariArchivePath, warnings, { includePasswords }),
    null,
  )
  if (safariArchive?.warnings.length) warnings.push(...safariArchive.warnings)
  if (includeCreditCards) {
    warnings.push(warning({
      code: 'safari_credit_card_extraction_unsupported',
      message: 'Safari credit card extraction is not available from the Safari export archive or the supported on-disk profile stores.',
      path: profile.profilePath,
      browser: 'safari',
      surface: 'creditCards',
      recoverable: true,
    }))
  }
  const liveWindows = includeLiveTabs
    ? collectAndContinue(
        warnings,
        {
          code: 'live_tabs_failed',
          message: 'Could not read Safari live tabs',
          path: profile.profilePath,
          browser: 'safari',
          surface: 'liveTabs',
        },
        () => readCachedLiveTabs('safari', timeoutMs, warnings, options),
        [],
      )
    : undefined
  const tabs = collectAndContinue(
    warnings,
    {
      code: 'tabs_extract_failed',
      message: 'Could not read Safari tabs snapshot',
      path: profile.profilePath,
      browser: 'safari',
      surface: 'tabs',
    },
    () => readSafariTabsSnapshot(profile.profilePath, warnings) ?? (liveWindows?.length ? liveWindowsToSnapshot(liveWindows) : null),
    liveWindows?.length ? liveWindowsToSnapshot(liveWindows) : null,
  )
  const archiveBookmarks = safariArchive?.bookmarks ?? []
  const bookmarks = includeBookmarks
    ? collectAndContinue(
        warnings,
        {
          code: 'bookmarks_extract_failed',
          message: 'Could not read Safari bookmarks',
          path: safariSourcePath(profile.profilePath, 'bookmarks') ?? profile.profilePath,
          browser: 'safari',
          surface: 'bookmarks',
        },
        () => (archiveBookmarks.length > 0 ? archiveBookmarks : readSafariBookmarks(profile.profilePath, warnings)),
        archiveBookmarks,
      )
    : []
  const bookmarkFolders = [
    ...foldersFromBookmarks(bookmarks),
    ...foldersFromTabsSnapshot(tabs),
  ]
  const preferences = includePreferences
    ? collectAndContinue(
        warnings,
        {
          code: 'preferences_extract_failed',
          message: 'Could not read Safari preferences',
          path: profile.profilePath,
          browser: 'safari',
          surface: 'preferences',
        },
        () => safariPreferences(home, warnings),
        null,
      )
    : null
  const history = includeHistory
    ? collectAndContinue(
        warnings,
        {
          code: 'history_extract_failed',
          message: 'Could not read Safari history',
          path: safariSourcePath(profile.profilePath, 'history') ?? profile.profilePath,
          browser: 'safari',
          surface: 'history',
        },
        () => safariArchive?.history ?? safariHistorySummary(profile.profilePath, warnings),
        undefined,
      )
    : undefined
  const cookies = includeCookies
    ? collectAndContinue(
        warnings,
        {
          code: 'cookies_extract_failed',
          message: 'Could not read Safari cookies',
          path: profile.profilePath,
          browser: 'safari',
          surface: 'cookies',
        },
        () => readSafariCookies(home, warnings) ?? { count: 0, entries: [] },
        { count: 0, entries: [] },
      )
    : undefined
  const favicons = includeFavicons
    ? collectAndContinue(
        warnings,
        {
          code: 'favicons_extract_failed',
          message: 'Could not read Safari favicons',
          path: profile.profilePath,
          browser: 'safari',
          surface: 'favicons',
        },
        () => readSafariFavicons(profile.profilePath, warnings),
        undefined,
      )
    : undefined
  const siteStorage = includeSiteStorage
    ? collectAndContinue(
        warnings,
        {
          code: 'site_storage_extract_failed',
          message: 'Could not read Safari site storage inventory',
          path: profile.profilePath,
          browser: 'safari',
          surface: 'siteStorage',
        },
        () => readSafariSiteStorage(profile.profilePath),
        undefined,
      )
    : undefined

  return {
    version: 1,
    browser: 'safari',
    browserName: profile.browserName,
    profileName: profile.profileName,
    profilePath: profile.profilePath,
    extractedAt: new Date().toISOString(),
    supportedSurfaces: profile.supportedSurfaces,
    tabs,
    bookmarks,
    bookmarkFolders,
    preferences,
    ...(includeHistory ? { history } : {}),
    ...(includePasswords ? { passwords: { count: safariArchive?.passwords.length ?? 0, entries: safariArchive?.passwords ?? [] } } : {}),
    ...(includeCookies ? { cookies } : {}),
    ...(includeCreditCards ? { creditCards: { count: 0, entries: [] } } : {}),
    ...(includeFavicons ? { favicons } : {}),
    ...(includeSiteStorage ? { siteStorage } : {}),
    ...(liveWindows ? { liveWindows } : {}),
    raw: {},
    warnings,
  }
}

export function extractBrowserProfiles(options: ExtractProfilesOptions = {}): {
  profiles: BrowserProfileExtraction[]
  discovery: BrowserDiscoveryResult
  warnings: ProfileExtractorWarning[]
} {
  const discovery = discoverBrowserProfiles(options)
  const browserFilter = new Set(options.browsers ?? BROWSER_SUPPORT_CONFIGS.map((config) => config.source))
  const profileIds = options.profileIds ? new Set(options.profileIds) : null
  const candidates = discovery.profiles.filter((profile) =>
    browserFilter.has(profile.browser) &&
    (!profileIds || profileIds.has(profile.id)),
  )
  const internalOptions: InternalExtractOptions = {
    ...options,
    liveTabsCache: new Map<ExtractableBrowser, ExtractedLiveWindow[]>(),
    liveTabsWarningCache: new Map<ExtractableBrowser, ProfileExtractorWarning[]>(),
  }
  const profiles = candidates.map((profile) => extractProfile(profile, internalOptions))
  return {
    profiles,
    discovery,
    warnings: [
      ...discovery.warnings,
      ...profiles.flatMap((profile) => profile.warnings),
    ],
  }
}

export function refreshDiaPinnedTabsForSelectedProfiles(
  profiles: readonly ExtractedProfileCandidate[],
  options: Pick<ExtractProfilesOptions, 'allowKeychainAccess'> = {},
): ExtractedProfileCandidate[] {
  return profiles.map((profile) => {
    if (profile.browser !== 'dia') return profile
    const sessionSnapshot = profile.pendingTabsSnapshot
      ?? { version: 1, tabs: [], groups: [], activeTabIndex: null }
    if (!profile.userDataPath || !options.allowKeychainAccess) return profile
    const encryptedDiaSnapshot = readDiaEncryptedPinnedTabsSnapshot(profile.userDataPath, basename(profile.profilePath))
    if (!encryptedDiaSnapshot) return profile
    return {
      ...profile,
      pendingTabsSnapshot: mergePinnedTabsByUrl(sessionSnapshot, encryptedDiaSnapshot),
    }
  })
}

export function switchDiaProfilesForLiveRefresh(): readonly string[] {
  return DIA_PROFILE_SHORTCUTS
}
