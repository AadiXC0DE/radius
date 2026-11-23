// SPDX-License-Identifier: Apache-2.0
// Adapted from Ardia, Copyright 2026 Mantra Patel (Apache-2.0 own-source files):
// packages/import/ios/Core/Discovery.swift and packages/expo-windows/src/import/
// {browsers,discovery}.ts at 7680d16979b3df05ea568933516e5fe4bfdcd540.
// Radius modifications: typed channel ownership, explicit diagnostics, safe path
// validation, and delegation to the shared Chromium readers. No Helium code.
import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve, win32 } from 'node:path'

import { readChromiumBookmarks, readChromiumSession } from './chromium-reader.js'
import type {
  BrowserDiscoveryResult,
  ExtractedProfileCandidate,
  ProfileExtractorSurface,
  ProfileExtractorWarning,
  SurfaceAvailability,
} from './types.js'

export type BraveChannel = 'stable' | 'beta' | 'nightly'

const CHANNELS = [
  { channel: 'stable', browserName: 'Brave', directory: 'Brave-Browser', bundleId: 'com.brave.Browser' },
  { channel: 'beta', browserName: 'Brave Beta', directory: 'Brave-Browser-Beta', bundleId: 'com.brave.Browser.beta' },
  { channel: 'nightly', browserName: 'Brave Nightly', directory: 'Brave-Browser-Nightly', bundleId: 'com.brave.Browser.nightly' },
] as const

export type BraveSafeStorageItem = { service: string; account: string }

/** Descriptors only. Try the channel fallback only if the vendor item is absent,
 * never after access is denied. Credential acquisition remains consent-gated by
 * the caller; a cache must include the channel/root and service/account identity. */
export function braveSafeStorageItems(channel: BraveChannel): BraveSafeStorageItem[] {
  const definition = CHANNELS.find((entry) => entry.channel === channel)
  if (!definition) throw new Error(`Unsupported Brave channel: ${channel}`)
  return [
    { service: 'Brave Safe Storage', account: 'Brave' },
    ...(channel === 'stable' ? [] : [{
      service: `${definition.browserName} Safe Storage`, account: definition.browserName,
    }]),
  ]
}

export type BraveUserDataRoot = {
  channel: BraveChannel
  browserName: string
  bundleId: string
  userDataPath: string
}

export type BraveRootOptions = {
  homeDir?: string
  platform?: NodeJS.Platform
  localAppData?: string
  xdgConfigHome?: string
  channels?: readonly BraveChannel[]
}

/** Pure path resolution; does not probe installed apps, profiles, or Keychain.
 * An explicit home never leaks into the running user's environment directories. */
export function resolveBraveUserDataRoots(options: BraveRootOptions = {}): BraveUserDataRoot[] {
  const platform = options.platform ?? process.platform
  const home = options.homeDir ?? homedir()
  const path = platform === 'win32' ? win32 : { join }
  let base: string
  switch (platform) {
    case 'darwin': base = join(home, 'Library', 'Application Support'); break
    case 'win32':
      base = options.localAppData ?? (options.homeDir === undefined ? process.env.LOCALAPPDATA : undefined)
        ?? win32.join(home, 'AppData', 'Local')
      break
    case 'linux':
      base = options.xdgConfigHome ?? (options.homeDir === undefined ? process.env.XDG_CONFIG_HOME : undefined)
        ?? join(home, '.config')
      break
    default: return []
  }
  return CHANNELS.filter((entry) => !options.channels || options.channels.includes(entry.channel)).map((entry) => ({
    channel: entry.channel,
    browserName: entry.browserName,
    bundleId: entry.bundleId,
    userDataPath: path.join(base, 'BraveSoftware', entry.directory, ...(platform === 'win32' ? ['User Data'] : [])),
  }))
}

/** Injectable only to make access-denial and damaged-filesystem tests deterministic. */
export type BraveDiscoveryFileSystem = {
  kind(path: string): 'file' | 'directory' | 'symlink' | 'other'
  readDirectory(path: string): string[]
  readText(path: string): string
}

const FILE_SYSTEM: BraveDiscoveryFileSystem = {
  kind(path) {
    const stat = lstatSync(path)
    return stat.isSymbolicLink() ? 'symlink' : stat.isDirectory() ? 'directory' : stat.isFile() ? 'file' : 'other'
  },
  readDirectory: (path) => readdirSync(path),
  readText: (path) => readFileSync(path, 'utf8'),
}

export type BraveDiscoveryOptions = BraveRootOptions & { fileSystem?: BraveDiscoveryFileSystem }
export type BraveProfileCandidate = ExtractedProfileCandidate & {
  browser: 'brave'
  channel: BraveChannel
  sourceProfileId: string
  isDefault: boolean
  userDataPath: string
}
export type BraveDiscoveryResult = Omit<BrowserDiscoveryResult, 'profiles'> & { profiles: BraveProfileCandidate[] }

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined
}

function errorCode(error: unknown): string {
  return String(record(error).code ?? '')
}

function validDirectoryName(name: string): boolean {
  return Boolean(name) && name !== '.' && name !== '..' && !/[/\\:\x00]/.test(name)
    && name !== 'System Profile' && name !== 'Guest Profile'
}

function ownedRootPaths(root: string): string[] {
  // Windows adds User Data below the channel directory. Checking only the leaf
  // would allow a linked channel directory to silently point at another channel.
  return basename(root) === 'User Data' ? [dirname(dirname(root)), dirname(root), root] : [dirname(root), root]
}

function diagnostic(code: string, message: string, path: string, error?: unknown): ProfileExtractorWarning {
  const denied = ['EACCES', 'EPERM'].includes(errorCode(error))
  return {
    code: denied ? 'brave_browser_data_access_required' : code,
    message: `${message}${error instanceof Error ? `: ${error.message}` : ''}`,
    browser: 'brave', path, surface: 'profiles', recoverable: true,
    ...(denied ? { permission: 'browserData' as const, requiresUserConsent: true,
      suggestedAction: 'Grant access to the selected Brave data directory and retry that same profile.' } : {}),
  }
}

function inspectKind(fs: BraveDiscoveryFileSystem, path: string, warnings: ProfileExtractorWarning[]): ReturnType<BraveDiscoveryFileSystem['kind']> | undefined {
  try {
    const kind = fs.kind(path)
    if (kind === 'symlink') {
      warnings.push(diagnostic('brave_unsafe_path', 'Refusing a symbolic link in the Brave source', path))
      return undefined
    }
    return kind
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') warnings.push(diagnostic('brave_path_unreadable', 'Could not inspect Brave data', path, error))
    return undefined
  }
}

function directoryEntries(fs: BraveDiscoveryFileSystem, path: string, warnings: ProfileExtractorWarning[]): string[] {
  try { return fs.readDirectory(path) } catch (error) {
    warnings.push(diagnostic('brave_directory_unreadable', 'Could not enumerate Brave data', path, error))
    return []
  }
}

function profileAvailability(fs: BraveDiscoveryFileSystem, path: string, warnings: ProfileExtractorWarning[]): SurfaceAvailability[] {
  const kinds = new Map(directoryEntries(fs, path, warnings).map((name) => [name, inspectKind(fs, join(path, name), warnings)]))
  const has = (...names: string[]) => names.some((name) => kinds.get(name) === 'file')
  const directoryHas = (directory: string, pattern: RegExp) => {
    if (kinds.get(directory) !== 'directory') return false
    // Inspect all matching entries so an unreadable/symlinked sibling isn't hidden.
    return directoryEntries(fs, join(path, directory), warnings)
      .filter((name) => pattern.test(name))
      .map((name) => inspectKind(fs, join(path, directory, name), warnings) === 'file').some(Boolean)
  }
  const clearTabs = has('Last Session', 'Current Session') || directoryHas('Sessions', /^Session_\d+$/)
  const encryptedTabs = directoryHas('Sessions_Encrypted', /^Session_\d+$/)
  const restoreTabs = has('Last Tabs', 'Current Tabs') || directoryHas('Sessions', /^Tabs_\d+$/)
  if (restoreTabs && !clearTabs && !encryptedTabs) {
    warnings.push({ ...diagnostic('brave_tab_restore_unsupported', 'Only TabRestoreService data was found; the shared reader cannot reconstruct a current SessionService snapshot from it', path), surface: 'tabs' })
  }
  const tabs = clearTabs || encryptedTabs || restoreTabs
  const bookmarks = has('Bookmarks', 'AccountBookmarks')
  const cookies = has('Cookies') || directoryHas('Network', /^Cookies$/)
  const found: SurfaceAvailability[] = [
    { surface: 'tabs', available: tabs, ...(encryptedTabs ? { requiresUserConsent: true,
      warning: 'Encrypted Brave sessions need an explicitly authorized decryption provider; discovery does not unlock them.' } : {}) },
    { surface: 'tabGroups', available: tabs, ...(encryptedTabs ? { requiresUserConsent: true } : {}), warning: 'Saved session data must be parsed to determine which tab groups are recoverable.' },
    { surface: 'bookmarks', available: bookmarks },
    { surface: 'folders', available: bookmarks || tabs },
    { surface: 'history', available: has('History') },
    { surface: 'downloadHistory', available: has('History') },
    { surface: 'cookies', available: cookies, requiresUserConsent: true },
    { surface: 'passwords', available: has('Login Data', 'Login Data For Account'), requiresUserConsent: true },
    { surface: 'creditCards', available: has('Web Data'), requiresUserConsent: true },
    { surface: 'autofill', available: has('Web Data') },
    { surface: 'preferences', available: has('Preferences', 'Secure Preferences') },
    { surface: 'favicons', available: has('Favicons') },
    { surface: 'extensions', available: kinds.get('Extensions') === 'directory' },
    { surface: 'siteStorage', available: ['Local Storage', 'IndexedDB', 'Service Worker', 'Session Storage'].some((name) => kinds.get(name) === 'directory') },
  ]
  // This is file-level availability, not a claim that a store contains rows or
  // that encrypted sessions/credentials can be read without consent and a key.
  return found.some((entry) => entry.available) ? [{ surface: 'profiles', available: true }, ...found] : []
}

/** Local State order first, then other cached profiles, then valid on-disk
 * Default/Profile directories. last_used annotates a profile; it never reorders
 * or replaces the user's selected account. Missing channels are not errors. */
export function discoverBraveProfiles(options: BraveDiscoveryOptions = {}): BraveDiscoveryResult {
  const fs = options.fileSystem ?? FILE_SYSTEM
  const profiles: BraveProfileCandidate[] = []
  const warnings: ProfileExtractorWarning[] = []
  if (!['darwin', 'win32', 'linux'].includes(options.platform ?? process.platform)) {
    warnings.push({ code: 'brave_platform_unsupported', message: 'Brave profile discovery supports macOS, Windows, and Linux roots only.', browser: 'brave', surface: 'profiles' })
  }
  for (const root of resolveBraveUserDataRoots(options)) {
    const rootWarnings: ProfileExtractorWarning[] = []
    let rootKind: ReturnType<typeof inspectKind>
    for (const path of ownedRootPaths(root.userDataPath)) {
      rootKind = inspectKind(fs, path, rootWarnings)
      if (rootKind !== 'directory') break
    }
    if (rootKind !== 'directory') {
      if (rootKind) rootWarnings.push(diagnostic('brave_invalid_root', 'Brave user data root is not a directory', root.userDataPath))
      warnings.push(...rootWarnings)
      continue
    }
    const localStatePath = join(root.userDataPath, 'Local State')
    let state: Record<string, unknown> = {}
    const stateKind = inspectKind(fs, localStatePath, rootWarnings)
    if (stateKind === 'file') {
      try {
        const parsed: unknown = JSON.parse(fs.readText(localStatePath))
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Expected a Local State object')
        const profileState = record(parsed).profile
        if (profileState !== undefined && (!profileState || typeof profileState !== 'object' || Array.isArray(profileState))) {
          throw new Error('Expected Local State profile to be an object')
        }
        state = record(record(parsed).profile)
        if (state.info_cache !== undefined && (state.info_cache === null || typeof state.info_cache !== 'object' || Array.isArray(state.info_cache))) {
          throw new Error('Expected profile.info_cache to be an object')
        }
        if (state.profiles_order !== undefined && (!Array.isArray(state.profiles_order) || state.profiles_order.some((value: unknown) => typeof value !== 'string'))) {
          rootWarnings.push(diagnostic('brave_invalid_profile_order', 'Local State has an invalid profile order; using valid entries and filesystem fallback', localStatePath))
        }
        if (state.last_used !== undefined && typeof state.last_used !== 'string') {
          rootWarnings.push(diagnostic('brave_invalid_last_used', 'Local State last_used is not a profile identifier; no account is inferred from it', localStatePath))
        }
      } catch (error) {
        rootWarnings.push(diagnostic('brave_local_state_unreadable', 'Could not read Brave Local State; using valid filesystem profiles', localStatePath, error))
      }
    } else if (stateKind) {
      rootWarnings.push(diagnostic('brave_local_state_unreadable', 'Brave Local State is not a file; using valid filesystem profiles', localStatePath))
    }
    const infoCache = record(state.info_cache)
    for (const [name, info] of Object.entries(infoCache)) {
      if (!info || typeof info !== 'object' || Array.isArray(info)) {
        rootWarnings.push(diagnostic('brave_invalid_profile_metadata', `Local State metadata for ${name} is not an object; using its exact directory identity`, localStatePath))
      } else if (['name', 'shortcut_name', 'gaia_name', 'user_name', 'email'].some((key) => record(info)[key] !== undefined && typeof record(info)[key] !== 'string')) {
        rootWarnings.push(diagnostic('brave_invalid_profile_metadata', `Local State metadata for ${name} contains a non-string name or account label; using valid fields only`, localStatePath))
      }
    }
    const order = Array.isArray(state.profiles_order) ? state.profiles_order.filter((value): value is string => typeof value === 'string') : []
    const fallback = directoryEntries(fs, root.userDataPath, rootWarnings).sort()
      .filter((name) => name === 'Default' || name.startsWith('Profile '))
    const names = [...new Set([...order, ...Object.keys(infoCache).sort(), ...fallback])]
    for (const name of names) {
      const profilePath = join(root.userDataPath, name)
      if (!validDirectoryName(name)) {
        rootWarnings.push(diagnostic('brave_invalid_profile_id', 'Ignoring an unsafe or non-user Brave profile identifier', profilePath))
        continue
      }
      const profileWarnings: ProfileExtractorWarning[] = []
      const kind = inspectKind(fs, profilePath, profileWarnings)
      const availability = kind === 'directory' ? profileAvailability(fs, profilePath, profileWarnings) : []
      if (!availability.length) {
        if (order.includes(name) || Object.hasOwn(infoCache, name)) {
          profileWarnings.push(diagnostic('brave_profile_unavailable', 'The indexed Brave profile is missing, empty, or unreadable; no other account was substituted', profilePath))
        }
        rootWarnings.push(...profileWarnings)
        continue
      }
      const info = record(infoCache[name])
      const profileName = text(info.name) ?? text(info.shortcut_name) ?? text(info.gaia_name) ?? name
      const profileDetail = text(info.user_name) ?? text(info.email)
      profiles.push({
        id: `brave:${profilePath}`, browser: 'brave', browserName: root.browserName,
        profileName, ...(profileDetail ? { profileDetail } : {}), profilePath,
        userDataPath: root.userDataPath, channel: root.channel, sourceProfileId: name,
        isDefault: name === (text(state.last_used) ?? 'Default'),
        supportedSurfaces: availability.filter((entry) => entry.available).map((entry) => entry.surface),
        availability, warnings: [...rootWarnings, ...profileWarnings],
      })
      warnings.push(...profileWarnings)
    }
    warnings.push(...rootWarnings)
  }
  return { profiles, warnings }
}

/** Validates a persisted generic candidate too, since Radius's adapter may not
 * carry Brave-only fields. Requires the exact root/path; never rediscovers by
 * name or switches to Default/last_used if the source disappears. */
export function validateBraveProfileSelection(profile: ExtractedProfileCandidate): BraveChannel {
  if (profile.browser !== 'brave' || !profile.userDataPath) throw new Error('A Brave source and exact user data root are required')
  const root = resolve(profile.userDataPath)
  const path = resolve(profile.profilePath)
  const channelDirectory = basename(root) === 'User Data' ? basename(dirname(root)) : basename(root)
  const definition = CHANNELS.find((entry) => entry.directory === channelDirectory)
  if (!definition || dirname(path) !== root || !validDirectoryName(basename(path))) throw new Error('Invalid Brave channel or profile ownership')
  const supplied = profile as Partial<BraveProfileCandidate>
  if ((supplied.channel !== undefined && supplied.channel !== definition.channel)
    || (supplied.sourceProfileId !== undefined && supplied.sourceProfileId !== basename(path))) throw new Error('Brave profile identity does not match its source path')
  if (profile.id !== `brave:${profile.profilePath}`) throw new Error('Brave profile id does not match its source path')
  if ([...ownedRootPaths(root), path].some((entry) => FILE_SYSTEM.kind(entry) !== 'directory')) throw new Error('Brave source must be a real profile directory, not a symbolic link')
  return definition.channel
}

function selectionWarning(profile: ExtractedProfileCandidate, surface: ProfileExtractorSurface, error: unknown): ProfileExtractorWarning {
  return { ...diagnostic('brave_profile_selection_invalid', 'Cannot read the selected Brave profile; no other account was substituted', profile.profilePath, error), surface }
}

export function readBraveSession(profile: ExtractedProfileCandidate, options?: Parameters<typeof readChromiumSession>[1]): ReturnType<typeof readChromiumSession> {
  try { validateBraveProfileSelection(profile) } catch (error) {
    return { status: 'error', value: null, warnings: [...profile.warnings, selectionWarning(profile, 'tabs', error)] }
  }
  const result = readChromiumSession(profile.profilePath, options)
  const warnings = [...profile.warnings, ...result.warnings,
    ...(result.status === 'missing' ? [{ ...diagnostic('brave_session_missing', 'No supported saved session exists in the selected Brave profile', profile.profilePath), surface: 'tabs' as const }] : []),
  ].map((warning) => ({ ...warning, browser: 'brave' as const }))
  return { ...result, status: result.status === 'complete' && warnings.length ? 'partial' : result.status, warnings }
}

export function readBraveBookmarks(profile: ExtractedProfileCandidate): ReturnType<typeof readChromiumBookmarks> {
  try { validateBraveProfileSelection(profile) } catch (error) {
    return { status: 'error', value: [], warnings: [...profile.warnings, selectionWarning(profile, 'bookmarks', error)] }
  }
  const result = readChromiumBookmarks(profile.profilePath)
  const warnings = [...profile.warnings, ...result.warnings,
    ...(result.status === 'missing' ? [{ ...diagnostic('brave_bookmarks_missing', 'No bookmark store exists in the selected Brave profile', profile.profilePath), surface: 'bookmarks' as const }] : []),
  ].map((warning) => ({ ...warning, browser: 'brave' as const }))
  return { ...result, status: result.status === 'complete' && warnings.length ? 'partial' : result.status, warnings }
}
