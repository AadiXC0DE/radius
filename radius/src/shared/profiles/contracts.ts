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
import type { BrowserShellSpace, CreateSpaceInput } from './spaces'

export type ProfileSwitcherMenuResult =
  | { action: 'select-profile'; profileId: string }
  | { action: 'open-private-window' }
  | { action: 'edit-profiles' }
  | null

export type ProfileSwitcherMenuShowRequest = {
  /**
   * The native sidebar owns its profile-control geometry. The screen point is
   * retained only so the legacy/horizontal presenter can remain a safe
   * compatibility fallback during the staged migration.
   */
  presentationTarget?: 'screen-point' | 'native-shell-profile-control'
  screenX: number
  screenY: number
}

export type BrowserShellProfilesApi = {
  onSpaceThemeUpdated?: (callback: (colorHex: string) => void) => () => void
  listSpaces: () => Promise<BrowserShellSpace[]>
  createSpace: (input: CreateSpaceInput, draftId: string) => Promise<BrowserShellSpace>
  switchSpace: (spaceId: string) => Promise<OpenProfileWindowResult>
  listProfiles: () => Promise<BrowserShellProfileRecord[]>
  getCurrentProfile: () => Promise<CurrentProfileContext>
  getCurrentProfileSync: () => CurrentProfileContext | null
  createProfile: (input?: CreateProfileInput) => Promise<BrowserShellProfileRecord>
  discoverBrowserImports: () => Promise<DiscoverBrowserImportsResult>
  importBrowserProfile: (input: ImportBrowserProfileInput) => Promise<BrowserShellProfileRecord>
  runBrowserImport: (input: BrowserImportRunInput) => Promise<BrowserImportRunResult>
  importChromeProfile: (input: ImportChromeProfileInput) => Promise<BrowserShellProfileRecord>
  openProfileWindow: (profileId: string) => Promise<OpenProfileWindowResult>
  /** Switch this browser surface's Space, retaining the previous Profile's runtime. */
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
   * Shows the macOS profile switcher. Integrated native-shell callers anchor
   * to their AppKit control; legacy callers use the supplied screen point.
   * Returns a semantic selection without mutating profile state.
   */
  showProfileSwitcherMenu: (
    request: ProfileSwitcherMenuShowRequest,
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
