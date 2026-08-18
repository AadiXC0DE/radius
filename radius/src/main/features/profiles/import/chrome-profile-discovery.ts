import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export type DiscoveredChromeProfile = {
  directoryName: string
  name: string
  path: string
}

type LocalStateProfileInfo = {
  name?: string
}

function getChromeUserDataPath(): string {
  return join(homedir(), 'Library', 'Application Support', 'Google', 'Chrome')
}

function loadProfileInfoCache(userDataPath: string): Record<string, LocalStateProfileInfo> {
  const localStatePath = join(userDataPath, 'Local State')
  if (!existsSync(localStatePath)) {
    return {}
  }

  try {
    const parsed = JSON.parse(readFileSync(localStatePath, 'utf8')) as {
      profile?: { info_cache?: Record<string, LocalStateProfileInfo> }
    }
    return parsed.profile?.info_cache ?? {}
  } catch {
    return {}
  }
}

function compareProfileDirectoryNames(a: string, b: string): number {
  if (a === 'Default') return -1
  if (b === 'Default') return 1
  return a.localeCompare(b, undefined, { numeric: true })
}

export function detectChromeProfiles(): DiscoveredChromeProfile[] {
  const userDataPath = getChromeUserDataPath()
  if (!existsSync(userDataPath)) {
    return []
  }

  const profileInfoCache = loadProfileInfoCache(userDataPath)
  const directoryEntries = readdirSync(userDataPath, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => name === 'Default' || /^Profile \d+$/.test(name))
    .sort(compareProfileDirectoryNames)

  return directoryEntries.map((directoryName) => ({
    directoryName,
    name: profileInfoCache[directoryName]?.name?.trim() || directoryName,
    path: join(userDataPath, directoryName),
  }))
}
