import type {
  BrowserImportRunInput,
  BrowserImportRunResult,
  BrowserShellProfileRecord,
  CreateProfileInput,
  CurrentProfileContext,
  DiscoverBrowserImportsResult,
  ImportBrowserProfileInput,
  ImportChromeProfileInput,
  OpenProfileWindowResult,
  SetProfileColorInput,
} from './types'

export type ProfileSwitcherMenuResult =
  | { action: 'select-profile'; profileId: string }
  | { action: 'open-private-window' }
  | { action: 'edit-profiles' }
  | null

export type BrowserShellProfilesApi = {
  listProfiles: () => Promise<BrowserShellProfileRecord[]>
  getCurrentProfile: () => Promise<CurrentProfileContext>
  getCurrentProfileSync: () => CurrentProfileContext | null
  createProfile: (input?: CreateProfileInput) => Promise<BrowserShellProfileRecord>
  discoverBrowserImports: () => Promise<DiscoverBrowserImportsResult>
  importBrowserProfile: (input: ImportBrowserProfileInput) => Promise<BrowserShellProfileRecord>
  runBrowserImport: (input: BrowserImportRunInput) => Promise<BrowserImportRunResult>
  importChromeProfile: (input: ImportChromeProfileInput) => Promise<BrowserShellProfileRecord>
  openProfileWindow: (profileId: string) => Promise<OpenProfileWindowResult>
  switchProfile: (profileId: string) => Promise<OpenProfileWindowResult>
  pickChromeProfileDirectory: () => Promise<string | null>
  pickBrowserProfileDirectory: () => Promise<string | null>
  consumePendingImportedTabs: (profileId: string) => Promise<void>
  setProfileColor: (input: SetProfileColorInput) => Promise<BrowserShellProfileRecord | null>
  /**
   * Subscribes to push notifications fired whenever the profile registry
   * changes (rename, color change, default flip, delete). Returns an
   * unsubscribe function. Used by the renderer profile context to keep its
   * cached state and the chrome tint in sync with native settings edits.
   */
  onProfilesUpdated: (callback: () => void) => () => void
  /**
   * Shows the macOS native profile switcher NSMenu anchored at the given
   * screen coordinates. Returns the user's selection so the renderer can
   * react (open a profile window, jump into Settings, or do nothing if the
   * menu was dismissed).
   */
  showProfileSwitcherMenu: (
    screenX: number,
    screenY: number,
  ) => Promise<ProfileSwitcherMenuResult>
}

export type {
  BrowserImportProgressEvent,
  BrowserImportAvailability,
  BrowserImportProfileResult,
  BrowserImportRunInput,
  BrowserImportRunResult,
  BrowserImportSource,
  BrowserImportSurface,
  BrowserImportWarningDetail,
  BrowserShellProfileImportStores,
  BrowserShellProfileImportSummary,
  BrowserShellImportedTabsSnapshot,
  BrowserShellProfileRecord,
  CreateProfileInput,
  CurrentProfileContext,
  DiscoveredBrowserImportProfile,
  DiscoverBrowserImportsResult,
  ImportBrowserProfileInput,
  ImportChromeProfileInput,
  OpenProfileWindowResult,
  SetProfileColorInput,
} from './types'
