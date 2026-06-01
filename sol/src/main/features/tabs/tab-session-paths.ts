import { join } from 'path'

function sanitizeProfileId(profileId: string | null): string {
  const value = profileId && profileId.trim() ? profileId.trim() : 'default'
  return value.replace(/[^a-zA-Z0-9._-]/g, '_')
}

export function legacyTabSessionPath(userDataPath: string, profileId: string | null): string {
  return join(userDataPath, 'tab-sessions', `${sanitizeProfileId(profileId)}.json`)
}

export function profileStorageTabSessionPath(profileStoragePath: string): string {
  return join(profileStoragePath, 'browser-shell', 'tab-session.json')
}

export function legacyRecentlyClosedTabsPath(userDataPath: string, profileId: string | null): string {
  return join(userDataPath, 'recently-closed-tabs', `${sanitizeProfileId(profileId)}.json`)
}

export function profileStorageRecentlyClosedTabsPath(profileStoragePath: string): string {
  return join(profileStoragePath, 'browser-shell', 'recently-closed-tabs.json')
}

export function tabSessionCandidatePaths(options: {
  userDataPath: string
  profileId: string | null
  profileStoragePath?: string | null
}): string[] {
  const paths = [
    ...(options.profileStoragePath ? [profileStorageTabSessionPath(options.profileStoragePath)] : []),
    legacyTabSessionPath(options.userDataPath, options.profileId),
  ]
  return Array.from(new Set(paths))
}

export function recentlyClosedTabsCandidatePaths(options: {
  userDataPath: string
  profileId: string | null
  profileStoragePath?: string | null
}): string[] {
  const paths = [
    ...(options.profileStoragePath ? [profileStorageRecentlyClosedTabsPath(options.profileStoragePath)] : []),
    legacyRecentlyClosedTabsPath(options.userDataPath, options.profileId),
  ]
  return Array.from(new Set(paths))
}
