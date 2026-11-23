export type ExtractableBrowser = 'chrome' | 'dia' | 'arc' | 'brave' | 'safari' | 'firefox'

export type ProfileExtractorSurface =
  | 'profiles'
  | 'tabs'
  | 'tabGroups'
  | 'bookmarks'
  | 'folders'
  | 'history'
  | 'downloadHistory'
  | 'cookies'
  | 'passwords'
  | 'creditCards'
  | 'autofill'
  | 'preferences'
  | 'favicons'
  | 'siteStorage'
  | 'liveTabs'
  | 'diaPinnedTabs'
  | 'extensions'

export type RadiusBrowserImportSurface =
  | 'tabs'
  | 'tabGroups'
  | 'bookmarks'
  | 'history'
  | 'cookies'
  | 'passwords'
  | 'creditCards'
  | 'autofill'
  | 'preferences'
  | 'siteStorage'
  | 'favicons'
  | 'downloadHistory'
  | 'extensions'

export type RadiusBrowserProfileImportStores = {
  tabs?: boolean
  tabGroups?: boolean
  history?: boolean
  cookies?: boolean
  passwords?: boolean
  creditCards?: boolean
  autofill?: boolean
  bookmarks?: boolean
  preferences?: boolean
  siteStorage?: boolean
  favicons?: boolean
  downloadHistory?: boolean
  extensions?: boolean
}

export type ProfileExtractorPermission =
  | 'automation'
  | 'browserData'
  | 'fullDiskAccess'
  | 'keychain'

export type ProfileExtractorWarning = {
  code: string
  message: string
  path?: string
  browser?: ExtractableBrowser
  surface?: ProfileExtractorSurface
  permission?: ProfileExtractorPermission
  requiresUserConsent?: boolean
  suggestedAction?: string
  recoverable?: boolean
}

export type SurfaceAvailability = {
  surface: ProfileExtractorSurface
  available: boolean
  requiresUserConsent?: boolean
  warning?: string
}

export type ChromiumLocalStateProfileInfo = {
  name?: string
  shortcut_name?: string
  gaia_name?: string
  user_name?: string
  email?: string
}

export type ExtractedProfileCandidate = {
  id: string
  browser: ExtractableBrowser
  browserName: string
  profileName: string
  profileDetail?: string
  profilePath: string
  userDataPath?: string
  workspaceId?: string
  workspaceName?: string
  isWorkspaceProfile?: boolean
  supportedSurfaces: ProfileExtractorSurface[]
  availability: SurfaceAvailability[]
  pendingTabsSnapshot?: ExtractedTabsSnapshot
  warnings: ProfileExtractorWarning[]
  sourcePresentation?: Record<string, unknown>
}

export type BrowserDiscoveryResult = {
  profiles: ExtractedProfileCandidate[]
  warnings: ProfileExtractorWarning[]
}

export type RadiusImportAvailability = {
  surface: RadiusBrowserImportSurface
  available: boolean
  requiresUserConsent?: boolean
  warning?: string
}

export type RadiusDiscoveredBrowserImportProfile = {
  id: string
  browser: ExtractableBrowser
  browserName: string
  profileName: string
  profileDetail?: string
  profilePath: string
  userDataPath?: string
  workspaceId?: string
  workspaceName?: string
  isWorkspaceProfile?: boolean
  pendingImportedTabsSnapshot?: ExtractedTabsSnapshot
  supportedSurfaces: RadiusBrowserImportSurface[]
  availability: RadiusImportAvailability[]
  warnings: string[]
}

export type RadiusDiscoverBrowserImportsResult = {
  profiles: RadiusDiscoveredBrowserImportProfile[]
  warnings: string[]
}

export type RadiusImportBrowserProfileInput = {
  name?: string
  avatar?: string
  sourceBrowser: ExtractableBrowser
  sourceProfilePath: string
  sourceUserDataPath?: string
  sourceProfileName?: string
  sourceWorkspaceId?: string
  sourceWorkspaceName?: string
  importOptions?: RadiusBrowserProfileImportStores
  pendingImportedTabsSnapshot?: ExtractedTabsSnapshot
}

export type ExtractedTab = {
  url: string
  title?: string
  sourceId?: string
  sourceSessionId?: number
  sourceSection?: 'favorites' | 'pinned' | 'tabs'
  groupId?: string
  pinned?: boolean
  windowId?: string
  active?: boolean
  customTitle?: string
  sourceRole?: 'favorite' | 'pinned' | 'tab'
  navigationHistory?: { activeIndex: number; entries: Array<{ url: string; title?: string }> }
  metadata?: Record<string, unknown>
}

export type ExtractedTabGroup = {
  id: string
  name: string
  collapsed: boolean
  createdAt: number
  pinned?: boolean
  sourceId?: string
  parentId?: string
  color?: string
  icon?: string
  orderIndex?: number
  tabIndexes: number[]
  metadata?: Record<string, unknown>
}

export type ExtractedTabSplit = {
  id: string
  axis: 'horizontal' | 'vertical'
  tabIndexes: number[]
  sizes?: number[]
  activeTabIndex?: number | null
}

export type ExtractedTabsSnapshot = {
  /** Complete source graph; stale session-only nodes must not be appended. */
  sourceIsAuthoritative?: boolean
  warnings?: string[]
  version: 1
  tabs: ExtractedTab[]
  groups: ExtractedTabGroup[]
  splits?: ExtractedTabSplit[]
  activeTabIndex: number | null
}

export type ExtractedBookmarkNode = ExtractedBookmarkFolder | ExtractedBookmark

export type ExtractedBookmarkFolder = {
  type: 'folder'
  id?: string
  title: string
  children: ExtractedBookmarkNode[]
  source?: string
  dateAdded?: string
  role?: string
  metadata?: Record<string, unknown>
}

export type ExtractedBookmark = {
  type: 'bookmark'
  id?: string
  title: string
  url: string
  source?: string
  dateAdded?: string
  role?: string
  metadata?: Record<string, unknown>
}

export type ExtractedHistoryVisit = {
  id?: string
  visitTime?: number
  transition?: number
  visitDuration?: number
  fromVisitId?: string
}

export type ExtractedHistoryEntry = {
  id?: string
  url: string
  title?: string
  visitCount?: number
  typedCount?: number
  lastVisitTime?: number
  hidden?: boolean
  visits?: ExtractedHistoryVisit[]
}

export type ExtractedHistorySummary = {
  count: number
  latestVisitTime?: number
  entries?: ExtractedHistoryEntry[]
}

export type ExtractedDownloadSummary = {
  count: number
  entries?: ExtractedDownloadEntry[]
}

export type ExtractedDownloadEntry = {
  id?: string
  currentPath?: string
  targetPath?: string
  startTime?: number
  endTime?: number
  receivedBytes?: number
  totalBytes?: number
  state?: number
  dangerType?: number
  interruptReason?: number
  opened?: boolean
  referrer?: string
  siteUrl?: string
  tabUrl?: string
  tabReferrerUrl?: string
  mimeType?: string
  originalMimeType?: string
  urlChain?: string[]
}

export type ExtractedAutofillSummary = {
  formEntryCount: number
  addressCount: number
  creditCardCount: number
  maskedCreditCardCount: number
  plusAddressCount: number
}

export type ExtractedCookie = {
  host: string
  path: string
  name: string
  value: string
  secure?: boolean
  httpOnly?: boolean
  hasExpire?: boolean
  persistent?: boolean
  sameSite?: number
  priority?: number
  partitionKey?: ExtractedCookiePartitionKey
  expiresAt?: number
  createdAt?: number
  lastAccessedAt?: number
}

export type ExtractedCookiePartitionKey = {
  topLevelSite: string
  hasCrossSiteAncestor?: boolean
} | string

export type ExtractedCookieSet = {
  count: number
  entries: ExtractedCookie[]
}

export type ExtractedPasswordEntry = {
  origin: string
  actionUrl?: string
  signonRealm?: string
  username: string
  password: string
  createdAt?: number
  lastUsedAt?: number
  timesUsed?: number
}

export type ExtractedPasswordSet = {
  count: number
  entries: ExtractedPasswordEntry[]
}

export type ExtractedCreditCardEntry = {
  guid?: string
  nameOnCard?: string
  cardNumber: string
  expirationMonth?: number
  expirationYear?: number
  nickname?: string
  billingAddressId?: string
  useCount?: number
  useDate?: number
  modifiedAt?: number
}

export type ExtractedCreditCardSet = {
  count: number
  entries: ExtractedCreditCardEntry[]
}

export type ExtractedFaviconBitmap = {
  width?: number
  height?: number
  lastUpdated?: number
  lastRequested?: number
  imageDataByteLength?: number
  imageDataBase64?: string
  mimeType?: string
}

export type ExtractedFaviconEntry = {
  pageUrl?: string
  iconUrl: string
  iconType?: number
  bitmaps: ExtractedFaviconBitmap[]
}

export type ExtractedFaviconSet = {
  count: number
  entries: ExtractedFaviconEntry[]
}

export type ExtractedSiteStorageType =
  | 'localStorage'
  | 'indexedDB'
  | 'serviceWorker'
  | 'sessionStorage'
  | 'fileSystem'
  | 'sharedStorage'
  | 'storageFoundation'
  | 'cacheStorage'
  | 'other'

export type ExtractedSiteStorageEntry = {
  type: ExtractedSiteStorageType
  path: string
  originKey?: string
  fileCount: number
  byteSize: number
}

export type ExtractedSiteStorageInventory = {
  count: number
  entries: ExtractedSiteStorageEntry[]
}

export type ExtractedLiveWindow = {
  id: string
  title?: string
  activeTabIndex: number | null
  tabs: ExtractedTab[]
}

export type BrowserProfileExtraction = {
  version: 1
  browser: ExtractableBrowser
  browserName: string
  profileName: string
  profileDetail?: string
  profilePath: string
  userDataPath?: string
  workspaceId?: string
  workspaceName?: string
  isWorkspaceProfile?: boolean
  extractedAt: string
  supportedSurfaces: ProfileExtractorSurface[]
  tabs: ExtractedTabsSnapshot | null
  bookmarks: ExtractedBookmarkNode[]
  bookmarkFolders: ExtractedBookmarkFolder[]
  preferences: Record<string, unknown> | null
  history?: ExtractedHistorySummary
  downloadHistory?: ExtractedDownloadSummary
  cookies?: ExtractedCookieSet
  passwords?: ExtractedPasswordSet
  creditCards?: ExtractedCreditCardSet
  autofill?: ExtractedAutofillSummary
  favicons?: ExtractedFaviconSet
  siteStorage?: ExtractedSiteStorageInventory
  liveWindows?: ExtractedLiveWindow[]
  raw: {
    localState?: Record<string, unknown>
    arcSidebar?: Record<string, unknown>
    diaProfileContainers?: Record<string, unknown>
  }
  warnings: ProfileExtractorWarning[]
}

export type ExtractProfilesOptions = {
  homeDir?: string
  browsers?: ExtractableBrowser[]
  profileIds?: string[]
  includePreferences?: boolean
  includeBookmarks?: boolean
  includeHistory?: boolean
  includeDownloadHistory?: boolean
  includeCookies?: boolean
  includePasswords?: boolean
  includeCreditCards?: boolean
  includeAutofill?: boolean
  includeFavicons?: boolean
  includeSiteStorage?: boolean
  includeLiveTabs?: boolean
  /**
   * Discovery opens each Chromium profile's databases to learn which surfaces
   * hold data. A caller that already knows what it will import can skip that:
   * those profiles are then listed with empty `availability` and
   * `supportedSurfaces`, which say nothing about what the profile contains.
   */
  skipSurfaceProbes?: boolean
  /**
   * Reading Dia's encrypted tabs.db requires the Dia Safe Storage Keychain item.
   * Discovery never touches this. Extraction only does it when this flag is true.
   */
  allowKeychainAccess?: boolean
  /**
   * Optional Safari export archive selected by the user in Radius's Safari import flow.
   * The extractor reads non-secret Bookmarks.html and History.json entries from it.
   */
  safariArchivePath?: string
  osascriptTimeoutMs?: number
}
