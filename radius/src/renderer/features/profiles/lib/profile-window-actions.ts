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
} from '@shared/profiles/contracts'

export function listProfiles(): Promise<BrowserShellProfileRecord[]> {
  return window.browserShell.profiles.listProfiles()
}

export function getCurrentProfile(): Promise<CurrentProfileContext> {
  return window.browserShell.profiles.getCurrentProfile()
}

export function getCurrentProfileSync(): CurrentProfileContext | null {
  try {
    return window.browserShell.profiles.getCurrentProfileSync()
  } catch {
    return null
  }
}

export function createProfile(input?: CreateProfileInput): Promise<BrowserShellProfileRecord> {
  return window.browserShell.profiles.createProfile(input)
}

export function discoverBrowserImports(): Promise<DiscoverBrowserImportsResult> {
  return window.browserShell.profiles.discoverBrowserImports()
}

export function importBrowserProfile(input: ImportBrowserProfileInput): Promise<BrowserShellProfileRecord> {
  return window.browserShell.profiles.importBrowserProfile(input)
}

export function runBrowserImport(input: BrowserImportRunInput): Promise<BrowserImportRunResult> {
  return window.browserShell.profiles.runBrowserImport(input)
}

export function importChromeProfile(input: ImportChromeProfileInput): Promise<BrowserShellProfileRecord> {
  return window.browserShell.profiles.importChromeProfile(input)
}

export function openProfileWindow(profileId: string): Promise<OpenProfileWindowResult> {
  return window.browserShell.profiles.openProfileWindow(profileId)
}

export function switchProfile(profileId: string): Promise<OpenProfileWindowResult> {
  return window.browserShell.profiles.switchProfile(profileId)
}

export function pickChromeProfileDirectory(): Promise<string | null> {
  return window.browserShell.profiles.pickChromeProfileDirectory()
}

export function pickBrowserProfileDirectory(): Promise<string | null> {
  return window.browserShell.profiles.pickBrowserProfileDirectory()
}

export function consumePendingImportedTabs(profileId: string): Promise<void> {
  return window.browserShell.profiles.consumePendingImportedTabs(profileId)
}

export function setProfileColor(input: SetProfileColorInput): Promise<BrowserShellProfileRecord | null> {
  return window.browserShell.profiles.setProfileColor(input)
}

export function onProfilesUpdated(callback: () => void): () => void {
  return window.browserShell.profiles.onProfilesUpdated(callback)
}

export function inferProfileNameFromPath(path: string): string {
  const normalized = path.replace(/\\/g, '/').replace(/\/+$/, '')
  const segments = normalized.split('/')
  return segments[segments.length - 1] || 'Imported Profile'
}
